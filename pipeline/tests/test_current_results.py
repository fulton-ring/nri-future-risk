import json

import geopandas as gpd
import pandas as pd
import pytest
from shapely.geometry import box

from fri_pipeline.current_results import package_geography, validate_version


def test_version_paths_cannot_escape_collection():
    assert validate_version("v20261111T120000Z") == "v20261111T120000Z"
    for value in ["../outside", "new/version", "", "v space"]:
        with pytest.raises(ValueError):
            validate_version(value)


def test_county_and_tract_files_share_dataset_but_have_own_version(tmp_path):
    version = "v20261111T120000Z"
    for level, fips in [("counties", "09110"), ("tracts", "09110000100")]:
        index = pd.Index([fips], name="geoid")
        geometry = gpd.GeoDataFrame(
            {"name": ["Capitol"], "state": ["CT"]},
            geometry=[box(-73, 41, -72, 42)],
            index=index,
            crs=4326,
        )
        baseline = pd.DataFrame({"DRGT_EALT": [100.0], "DRGT_RISKV": [120.0]}, index=index)
        scores = pd.DataFrame(
            {"DRGT_MID_LOWER_HM": [2.0], "DRGT_MID_LOWER_PALT": [200.0]}, index=index
        )
        record = package_geography(
            tmp_path,
            version,
            level,
            geometry,
            baseline,
            scores,
            {"baseline": "NRI v1.20"},
            {"checks": 1},
        )
        folder = tmp_path / "future-risk-index" / "fri" / level / version
        restored = gpd.read_parquet(folder / "geoparquet" / f"{level}.parquet")
        assert restored.geoid.tolist() == [fips]
        assert restored.DRGT_EALT.tolist() == [100.0]
        assert restored.DRGT_MID_LOWER_PALT.tolist() == [200.0]
        assert (
            json.loads((folder / "metadata" / "rating-bins.json").read_text())["baseline"]
            == "NRI v1.20"
        )
        assert record["file"] == level
        with pytest.raises(ValueError, match="immutable"):
            package_geography(tmp_path, version, level, geometry, baseline, scores, {}, {})


def test_every_catalog_conforms_to_official_portolan_schema_and_links_resolve(tmp_path):
    from pathlib import Path

    import jsonschema

    from fri_pipeline.current_results import write_catalog

    write_catalog(
        tmp_path,
        "v20261111",
        {("fri", "tracts"): {"title": "Tract results", "bbox": [-125, 24, -66, 50], "assets": {}}},
    )
    schema = json.loads(
        (Path(__file__).parents[1] / "reference/portolan-v0.2.0.schema.json").read_text()
    )
    for path in [*tmp_path.rglob("catalog.json"), *tmp_path.rglob("collection.json")]:
        value = json.loads(path.read_text())
        jsonschema.validate(value, schema)
        for link in value["links"]:
            if "://" not in link["href"]:
                assert (path.parent / link["href"]).resolve().is_file(), link


def test_model_inputs_are_their_own_file_linked_from_results(tmp_path):
    from fri_pipeline.catalog_text import model_input_title
    from fri_pipeline.current_results import input_media_type, validate_catalog_tree, write_catalog
    from fri_pipeline.results import asset

    version = "v20261201T000000Z"
    inputs = tmp_path / "future-risk-index/fri/model-inputs" / version
    records = {}
    assets = {}
    for level in ("counties", "tracts"):
        (inputs / level).mkdir(parents=True)
        for name in ("loca2_weights.npz", "area_ids.json"):
            path = inputs / level / name
            path.write_bytes(name.encode())
            assets[f"{level}-{name}"] = asset(
                path, inputs, model_input_title(level, name), input_media_type(name)
            )
        records[("fri", level)] = {
            "bbox": [-125, 24, -66, 50],
            "assets": {},
            "links": [
                {
                    "rel": "derived_from",
                    "href": f"../../model-inputs/{version}/collection.json",
                    "type": "application/json",
                }
            ],
        }
    records[("fri", "model-inputs")] = {"bbox": [-125, 24, -66, 50], "assets": assets}
    write_catalog(tmp_path, version, records)
    validate_catalog_tree(tmp_path)
    collection = json.loads((inputs / "collection.json").read_text())
    assert collection["assets"]["tracts-area_ids.json"] == {
        **collection["assets"]["tracts-area_ids.json"],
        "href": "tracts/area_ids.json",
        "type": "application/json",
        "title": "Census tract area IDs in weight-row order (area_ids.json)",
    }
    fri = json.loads((tmp_path / "future-risk-index/fri/catalog.json").read_text())
    assert [link["href"] for link in fri["links"] if link["rel"] == "child"] == [
        "counties/catalog.json",
        "tracts/catalog.json",
        "model-inputs/catalog.json",
    ]
    assert not (tmp_path / f"future-risk-index/fri/counties/{version}/prepared").exists()
