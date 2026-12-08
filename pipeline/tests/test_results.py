import json

import numpy as np
import pytest


def test_zarr_round_trip_preserves_zero_counts_masks_and_years(tmp_path):
    import xarray as xr

    from fri_pipeline.results import write_array_store

    path = tmp_path / "values.npz"
    values = np.array([[0.0, np.nan], [2.5, np.nan]], dtype=np.float32)
    np.savez(path, values=values, years=np.array([1976, 1977]))
    write_array_store(path, "fwi_historical_historical", tmp_path / "inputs.zarr")
    with xr.open_zarr(tmp_path / "inputs.zarr", consolidated=True) as data:
        np.testing.assert_array_equal(data["values"].values, values)
        np.testing.assert_array_equal(data["years"].values, [1976, 1977])
    counts = np.array([[0, 1], [5, 0]], dtype=np.uint16)
    np.savez(path, counts=counts, edges=np.array([-np.inf, np.inf]))
    write_array_store(path, "loca2_historical_historical", tmp_path / "histogram.zarr")
    with xr.open_zarr(tmp_path / "histogram.zarr", consolidated=True) as data:
        np.testing.assert_array_equal(data["counts"].values, counts)
        assert data["counts"].dtype == np.uint16


def test_portolan_collection_is_separate_and_links_survive_copy(tmp_path):
    from rashid import validate

    from fri_pipeline.results import render_catalog

    assets = {
        "report": {
            "href": "metadata/report.md",
            "type": "text/markdown",
            "roles": ["metadata"],
            "title": "Analysis report",
        }
    }
    for dataset, file in [("fri", "counties"), ("loca2", "loca2")]:
        path = tmp_path / "future-risk-index" / dataset / file / "v1" / "metadata"
        path.mkdir(parents=True)
        (path / "report.md").write_text("Synthetic fixture report")
    records = {
        (slug, file): {
            "file": file,
            "title": slug,
            "assets": assets,
            "bbox": [-125, 24, -66, 50],
            "columns": [],
        }
        for slug, file in [("fri", "counties"), ("loca2", "loca2")]
    }
    render_catalog(tmp_path, "v1", records, False)
    report = validate(tmp_path, data=False, schema=True)
    assert report.passed, [
        (f.rule_id, f.message) for f in report.findings if f.severity.value == "error"
    ]
    collection = json.loads((tmp_path / "future-risk-index/catalog.json").read_text())
    assert collection["id"] == "future-risk-index"
    for path in tmp_path.rglob("*.json"):
        data = json.loads(path.read_text())
        for item in [*data.get("links", []), *data.get("assets", {}).values()]:
            href = item["href"]
            if "://" not in href:
                assert (path.parent / href).resolve().exists(), (path, href)
    for dataset, file in [("fri", "counties"), ("loca2", "loca2")]:
        folder = tmp_path / "future-risk-index" / dataset / file / "v2/metadata"
        folder.mkdir(parents=True)
        (folder / "report.md").write_text("Second synthetic report")
    render_catalog(tmp_path, "v2", records, False)
    file_catalog = json.loads(
        (tmp_path / "future-risk-index/fri/counties/catalog.json").read_text()
    )
    assert {link["href"] for link in file_catalog["links"] if link["rel"] == "child"} == {
        "v1/collection.json",
        "v2/collection.json",
    }
    assert validate(tmp_path, data=False, schema=True).passed


def test_staging_requires_exact_reviewed_candidate_and_separate_collection(tmp_path):
    from fri_pipeline.results_cloud import check_approval
    from fri_pipeline.snapshot import sha256

    approved = tmp_path / "candidate.json"
    approved.write_text('{"id":"approved-candidate"}')
    package = {
        "collection": "future-risk-index",
        "publishable": True,
        "sourceRunManifest": "candidate.json",
        "sourceRunSha256": sha256(approved),
    }
    check_approval(package, approved)
    with pytest.raises(ValueError, match="reviewed"):
        check_approval({**package, "publishable": False}, approved)
    with pytest.raises(ValueError, match="reviewed"):
        check_approval({**package, "collection": "hifld"}, approved)
    with pytest.raises(ValueError, match="exact"):
        check_approval({**package, "sourceRunSha256": "a" * 64}, approved)


def test_candidate_packages_real_county_geometry_and_lossless_input_stores(tmp_path):
    import geopandas as gpd
    from rashid import validate
    from test_climate_run import prepared_snapshot

    from fri_pipeline.candidate import build_candidate
    from fri_pipeline.results import build_results

    snapshot = prepared_snapshot(tmp_path / "inputs")
    source_manifest = json.loads(snapshot.read_text())
    source_manifest["sources"][0]["url"] = "https://cirrus.ucsd.edu/synthetic-fixture.nc"
    snapshot.write_text(json.dumps(source_manifest))
    candidate = tmp_path / "candidate"
    build_candidate(candidate, "results-test", snapshot=str(snapshot), code_revision="a" * 40)
    originals = tmp_path / "originals.json"
    originals.write_text(
        json.dumps(
            {
                "complete": True,
                "sources": [
                    {
                        "sourceId": "synthetic",
                        "sha256": "a" * 64,
                        "bytes": 1,
                        "href": "originals/fixture/synthetic.nc",
                        "sourceUrl": "https://cirrus.ucsd.edu/synthetic-fixture.nc",
                    }
                ],
            }
        )
    )
    root = tmp_path / "results"
    package = build_results(
        candidate,
        snapshot,
        originals,
        root,
        "v20261025T120000Z",
        {"lat": np.array([35.0]), "lon": np.array([-100.0])},
    )
    parquet = root / "future-risk-index/fri/counties/v20261025T120000Z/geoparquet/counties.parquet"
    counties = gpd.read_parquet(parquet)
    assert len(counties) == package["featureCount"] == 3218
    assert counties.county_id.is_unique
    assert package["sourceRunManifest"] == "candidate.json"
    assert len(list(root.rglob("*.zarr"))) == 14
    version = "v20261025T120000Z"
    for dataset, file, count in [
        ("loca2", "prepared-histograms", 5),
        ("nex-gddp-cmip6", "prepared-monthly-means", 4),
        ("nex-gddp-fwi", "prepared-annual", 5),
    ]:
        folder = root / "future-risk-index" / dataset / file / version
        assert len(list((folder / "zarr").glob("*.zarr"))) == count
        collection = json.loads((folder / "collection.json").read_text())
        assert collection["id"] == f"future-risk-index/{dataset}/{file}/{version}"
        assert all(
            item["title"].startswith("Prepared ") and item["title"].endswith("(Zarr)")
            for key, item in collection["assets"].items()
            if key.startswith("zarr-")
        )
    raw = json.loads(
        (root / f"future-risk-index/loca2/raw-daily/{version}/collection.json").read_text()
    )
    assert raw["assets"]["original-synthetic"]["href"] == "netcdf/synthetic.nc"
    assert raw["assets"]["original-synthetic"]["title"] == "synthetic.nc (raw source file)"
    prepared = json.loads(
        (
            root / f"future-risk-index/loca2/prepared-histograms/{version}/collection.json"
        ).read_text()
    )
    assert not any(key.startswith("original-") for key in prepared["assets"])
    assert {
        "rel": "derived_from",
        "href": f"../../raw-daily/{version}/collection.json",
        "type": "application/json",
        "title": raw["title"],
    } in prepared["links"]
    assert package["datasetFiles"]["loca2"] == ["prepared-histograms", "raw-daily"]
    assert package["datasetFiles"]["fri"] == ["counties", "model-inputs"]
    dataset = json.loads((root / "future-risk-index/loca2/catalog.json").read_text())
    assert sorted(link["href"] for link in dataset["links"] if link["rel"] == "child") == [
        "prepared-histograms/catalog.json",
        "raw-daily/catalog.json",
    ]
    for legacy in ("loca2/loca2", "nex-gddp-cmip6/nex-gddp-cmip6", "nex-gddp-fwi/nex-gddp-fwi"):
        assert not (root / "future-risk-index" / legacy).exists()
    assert not (root / "future-risk-index/reproducibility").exists()
    assert not (root / "future-risk-index/county-risk").exists()
    assert package["sourceCopies"]
    assert all("/v20261025T120000Z/" in key for key in package["sourceCopies"])
    inputs = root / "future-risk-index/fri/model-inputs/v20261025T120000Z"
    assert (inputs / "counties/snapshot.json").exists()
    assert not (root / "future-risk-index/fri/counties/v20261025T120000Z/prepared").exists()
    county = json.loads(
        (root / "future-risk-index/fri/counties/v20261025T120000Z/collection.json").read_text()
    )
    assert not any("prepared" in item["href"] for item in county["assets"].values())
    assert {
        "rel": "derived_from",
        "href": "../../../fri/model-inputs/v20261025T120000Z/collection.json",
        "type": "application/json",
        "title": "Future Risk Index — model inputs",
    } in county["links"]
    validation = validate(root, data=False, schema=True)
    assert validation.passed, [(f.rule_id, f.message) for f in validation.errors]


def test_staging_accepts_published_single_file_and_split_layout_packages():
    from fri_pipeline.results_cloud import dataset_file_pairs

    published = {
        "fri": "counties",
        "loca2": "loca2",
        "nex-gddp-cmip6": "nex-gddp-cmip6",
        "nex-gddp-fwi": "nex-gddp-fwi",
        "landfire": "landfire",
        "census-boundaries": "counties",
    }
    assert dataset_file_pairs(published) == list(published.items())
    split = {
        "fri": ["counties", "model-inputs"],
        "loca2": ["prepared-histograms", "raw-daily"],
        "nex-gddp-fwi": ["prepared-annual", "raw-annual"],
        "landfire": ["fbfm40"],
    }
    assert ("loca2", "raw-daily") in dataset_file_pairs(split)
    for bad in ({"loca2": "raw-daily"}, {"loca2": ["loca2"]}, {"loca2": []}, {}):
        with pytest.raises(ValueError, match="identity"):
            dataset_file_pairs(bad)


def test_staging_uses_the_split_layout_copies_of_an_approved_manifest():
    from fri_pipeline.results_cloud import dataset_file_pairs, split_layout

    version = "v20261109T201655Z"
    old = f"future-risk-index/loca2/loca2/{version}/netcdf/a.nc"
    new = f"future-risk-index/loca2/raw-daily/{version}/netcdf/a.nc"
    package = {
        "collection": "future-risk-index",
        "version": version,
        "publishable": True,
        "datasetFiles": {"fri": "counties", "loca2": "loca2", "landfire": "landfire"},
        "files": {old: {"sha256": "a" * 64, "bytes": 1}},
    }
    supplement = {
        "layout": "split-raw-prepared",
        "collection": "future-risk-index",
        "version": version,
        "publishable": True,
        "derivedFrom": {"manifest": f"_releases/{version}.json", "sha256": "f" * 64},
        "datasetFiles": {
            "loca2": ["prepared-histograms", "raw-daily"],
            "landfire": ["fbfm40"],
        },
        "files": {new: {"sha256": "a" * 64, "bytes": 1}},
    }
    staged = split_layout(package, supplement, "f" * 64)
    assert dataset_file_pairs(staged["datasetFiles"]) == [
        ("fri", "counties"),
        ("loca2", "prepared-histograms"),
        ("loca2", "raw-daily"),
        ("landfire", "fbfm40"),
    ]
    assert staged["files"][new] == package["files"][old]
    for changed in ({"publishable": False}, {"version": "v1"}, {"layout": None}):
        with pytest.raises(ValueError, match="does not derive"):
            split_layout(package, {**supplement, **changed}, "f" * 64)
    with pytest.raises(ValueError, match="does not derive"):
        split_layout(package, supplement, "0" * 64)
