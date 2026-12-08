import base64
import hashlib
import io
import json
import posixpath
import zlib
from pathlib import Path

import pytest

from fri_pipeline import catalog_text, layout_migrate
from fri_pipeline.catalog_rewrite import GcsStore, rewrite
from fri_pipeline.layout_migrate import Bucket, migrate

V1 = "v20261109T201655Z"
V2 = "v20261111T211638Z"
OLD = "v20261025T140637Z"
ZARR = {
    "loca2": ["loca2_historical_historical", "loca2_ssp245_LATE"],
    "nex-gddp-cmip6": ["monthly_tas_ssp245"],
    "nex-gddp-fwi": ["fwi_ssp585_MID"],
}
RAW = {
    "loca2": "netcdf/historical_1950-2014.nc",
    "nex-gddp-cmip6": "netcdf/pr_historical_1950.nc",
    "nex-gddp-fwi": "netcdf/MME50_historical_1976.nc",
    "landfire": "geotiff/raw_-17395.0_220905.0.tiff",
}
NEW = {
    f"future-risk-index/{dataset}/{file}/{version}"
    for dataset, file, version in [
        ("loca2", "raw-daily", V1),
        ("loca2", "prepared-histograms", V1),
        ("nex-gddp-cmip6", "raw-daily", V1),
        ("nex-gddp-cmip6", "prepared-monthly-means", V1),
        ("nex-gddp-fwi", "raw-annual", V1),
        ("nex-gddp-fwi", "prepared-annual", V1),
        ("landfire", "fbfm40", V1),
        ("fri", "model-inputs", V2),
    ]
}


def published_tree(root: Path):
    """A bucket as published before the split: combined source files and fri prepared/."""
    from fri_pipeline.current_results import write_catalog
    from fri_pipeline.results import asset, render_catalog

    collection = root / "future-risk-index"
    records = {}
    for level in ("counties", "tracts"):
        folder = collection / "fri" / level / V2
        (folder / "prepared").mkdir(parents=True)
        (folder / "geoparquet").mkdir()
        (folder / "geoparquet" / f"{level}.parquet").write_bytes(b"results " + level.encode())
        names = ["area_ids.json", "loca2_weights.npz", "nex_weights.npz"]
        if level == "counties":
            names.append("fuel_shares.csv")
        for name in names:
            (folder / "prepared" / name).write_bytes(f"{level} {name}".encode())
        assets = {
            "geoparquet": asset(
                folder / "geoparquet" / f"{level}.parquet",
                folder,
                "Projections",
                "application/vnd.apache.parquet",
            ),
            **{
                name: asset(
                    folder / "prepared" / name,
                    folder,
                    name,
                    "application/octet-stream",
                    ("metadata",),
                )
                for name in names
            },
        }
        records[("fri", level)] = {"file": level, "bbox": [-125, 24, -66, 50], "assets": assets}
    write_catalog(root, V2, records)
    for version in (OLD, V1):
        sources = {}
        for dataset, legacy in catalog_text.LEGACY_FILES.items():
            folder = collection / dataset / legacy / version
            raw = folder / RAW[dataset]
            raw.parent.mkdir(parents=True)
            raw.write_bytes(f"raw {dataset} {version}".encode())
            (folder / "metadata").mkdir()
            (folder / "metadata/source_manifest.json").write_text(json.dumps({"d": dataset}))
            (folder / "metadata/analysis-counties.png").write_bytes(b"png")
            assets = {
                f"original-{dataset}": {
                    "href": RAW[dataset],
                    "title": raw.name,
                    "type": "application/netcdf",
                    "roles": ["data", "source"],
                    "file:size": raw.stat().st_size,
                    "file:checksum": "1220" + hashlib.sha256(raw.read_bytes()).hexdigest(),
                    "fri:original_url": f"https://example.org/{raw.name}",
                },
                "thumbnail": asset(
                    folder / "metadata/analysis-counties.png",
                    folder,
                    "Counties used in this analysis",
                    "image/png",
                    ("thumbnail",),
                ),
            }
            for name in ZARR.get(dataset, []):
                store = folder / "zarr" / f"{name}.zarr"
                (store / "values").mkdir(parents=True)
                (store / ".zmetadata").write_text("{}")
                (store / "values/0.0").write_bytes(f"{name} {version}".encode())
                assets[f"zarr-{name}"] = {
                    "href": f"zarr/{name}.zarr/",
                    "title": f"{name} (Zarr)",
                    "type": "application/vnd.zarr",
                    "roles": ["data", "source"],
                    "file:size": sum(p.stat().st_size for p in store.rglob("*") if p.is_file()),
                }
            sources[(dataset, legacy)] = {
                "file": legacy,
                "title": legacy,
                "assets": assets,
                "bbox": [-180, -90, 180, 90],
                "columns": [],
            }
        render_catalog(root, version, sources, True)
    (root / "_releases").mkdir()
    for version in (V1, V2):
        files = {
            p.relative_to(root).as_posix(): {
                "sha256": hashlib.sha256(p.read_bytes()).hexdigest(),
                "bytes": p.stat().st_size,
            }
            for p in sorted(root.rglob("*"))
            if p.is_file() and f"/{version}/" in p.as_posix()
        }
        release = {"version": version, "publishable": version == V1, "files": files}
        if version == V2:
            release["status"] = "review"
        (root / f"_releases/{version}.json").write_text(json.dumps(release))


def b64(digest):
    return base64.b64encode(digest).decode()


class FakeBlob:
    def __init__(self, bucket, name):
        self.bucket, self.name = bucket, name
        self.metadata = None
        self.cache_control = None
        self.content_encoding = None
        self._load()

    def _load(self):
        current = self.bucket.objects.get(self.name)
        if current:
            self.generation = current["generation"]
            self.size = len(current["data"])
            self.crc32c = current["crc32c"]
            self.md5_hash = current["md5"]
            self.metadata = dict(current["metadata"])
            self.cache_control = current["cache_control"]
            self.content_type = current["content_type"]

    def reload(self):
        self._load()

    def download_as_bytes(self, if_generation_match):
        assert self.bucket.objects[self.name]["generation"] == if_generation_match
        return self.bucket.objects[self.name]["data"]

    def _store(self, data, generation, **properties):
        current = self.bucket.objects.get(self.name)
        if (current["generation"] if current else 0) != generation:
            raise PreconditionFailed(self.name)
        self.bucket.counter += 1
        self.bucket.objects[self.name] = {
            "data": data,
            "generation": self.bucket.counter,
            "crc32c": b64(zlib.crc32(data).to_bytes(4, "big")),
            "md5": b64(hashlib.md5(data).digest()),
            **properties,
        }

    def upload_from_string(self, data, content_type, if_generation_match):
        self.bucket.writes.append((self.name, if_generation_match))
        self._store(
            data,
            if_generation_match,
            metadata=dict(self.metadata or {}),
            cache_control=self.cache_control,
            content_type=content_type,
        )

    def delete(self, if_generation_match):
        if self.bucket.objects[self.name]["generation"] != if_generation_match:
            raise PreconditionFailed(self.name)
        self.bucket.deletes.append((self.name, if_generation_match))
        del self.bucket.objects[self.name]

    def rewrite(self, source, token, if_generation_match, if_source_generation_match):
        assert if_generation_match == 0
        original = self.bucket.objects[source.name]
        assert original["generation"] == if_source_generation_match
        if token is None and self.bucket.chunked:
            return "more", 0, 0
        self.bucket.copies.append((source.name, self.name))
        self._store(
            original["data"],
            0,
            metadata=dict(original["metadata"]),
            cache_control=original["cache_control"],
            content_type=original["content_type"],
        )
        return None, 0, 0


class PreconditionFailed(Exception):
    pass


class FakeBucket:
    def __init__(self, root: Path):
        self.objects, self.writes, self.copies, self.counter = {}, [], [], 0
        self.deletes = []
        self.chunked = True
        for path in sorted(root.rglob("*")):
            if path.is_file():
                data = path.read_bytes()
                name = path.relative_to(root).as_posix()
                FakeBlob(self, name)._store(
                    data,
                    0,
                    metadata={"sha256": hashlib.sha256(data).hexdigest()},
                    cache_control="public, max-age=3600" if name.endswith("catalog.json") else None,
                    content_type=None,
                )

    def get_blob(self, name):
        return FakeBlob(self, name) if name in self.objects else None

    def blob(self, name):
        return FakeBlob(self, name)

    def snapshot(self):
        return {name: (o["data"], o["generation"]) for name, o in self.objects.items()}


class FakeClient:
    def __init__(self, bucket):
        self._bucket = bucket

    def bucket(self, name):
        assert name == "results"
        return self._bucket

    def list_blobs(self, name, prefix):
        return [
            FakeBlob(self._bucket, key)
            for key in sorted(self._bucket.objects)
            if key.startswith(prefix)
        ]


@pytest.fixture
def fake(tmp_path, monkeypatch):
    published_tree(tmp_path / "published")
    monkeypatch.setattr(
        layout_migrate,
        "COPIED_VERSIONS",
        {
            identity: (sources, tuple(m for m in manifests if m.startswith("_releases/")))
            for identity, (sources, manifests) in catalog_text.COPIED_VERSIONS.items()
        },
    )
    bucket = FakeBucket(tmp_path / "published")
    return bucket, Bucket("gs://results", client=FakeClient(bucket))


def run(store, **kwargs):
    return migrate(store, pin_manifests=[], out=io.StringIO(), **kwargs)


def test_dry_run_reports_copy_volume_and_writes_nothing(fake):
    bucket, store = fake
    before = bucket.snapshot()
    out = io.StringIO()
    summary = migrate(store, pin_manifests=[], out=out)
    assert bucket.snapshot() == before and bucket.writes == [] and bucket.copies == []
    assert set(summary["targets"]) == NEW
    expected = sum(
        len(data)
        for name, (data, _) in before.items()
        if (
            f"/{V1}/" in name
            and "/v20261025" not in name
            and any(
                name.startswith(f"future-risk-index/{d}/{f}/{V1}/{part}")
                for d, f in catalog_text.LEGACY_FILES.items()
                for part in ("netcdf/", "geotiff/", "zarr/")
            )
        )
        or f"/{V2}/prepared/" in name
    )
    shared = sum(
        len(before[f"future-risk-index/{d}/{f}/{V1}/{name}"][0]) * (2 if d in ZARR else 1)
        for d, f in catalog_text.LEGACY_FILES.items()
        for name in layout_migrate.SHARED
    )
    licence = len(before[f"future-risk-index/fri/counties/{V2}/LICENSE.md"][0])
    assert summary["copyBytes"] == expected + shared + licence
    row = summary["targets"][f"future-risk-index/loca2/prepared-histograms/{V1}"]
    assert row["copyObjects"] == 2 * 2 + len(layout_migrate.SHARED)
    assert f"future-risk-index/loca2/loca2/{V1}/collection.json" in summary["pinnedUntouched"]
    assert "future-risk-index/loca2/catalog.json" in summary["replace"]
    assert "copy bytes" in out.getvalue()


def test_apply_copies_verified_objects_writes_new_catalogs_and_repeats_cleanly(fake, tmp_path):
    bucket, store = fake
    before = bucket.snapshot()
    summary = run(store, dry_run=False)
    after = bucket.snapshot()
    changed = {name for name in before if after[name] != before[name]}
    assert changed == set(summary["replace"])
    assert all(name.count("/") == 2 for name in changed)
    for name, generation in bucket.writes:
        assert generation == (0 if name not in before else before[name][1])
    for source, target in bucket.copies:
        assert after[source][0] == after[target][0]
        assert (
            bucket.objects[target]["metadata"]["sha256"]
            == bucket.objects[source]["metadata"]["sha256"]
        )
    for name in before:
        if "/v2026" in name or name.startswith("_releases/") or "/loca2/loca2/" in name:
            assert after[name] == before[name], name

    from fri_pipeline.current_results import portolan_validator

    validator = portolan_validator()
    for identity in NEW:
        document = json.loads(after[f"{identity}/collection.json"][0])
        validator.validate(document)
        assert {key: document[key] for key in ("title", "description")} == catalog_text.text(
            identity
        )
        assert "pinned by _releases/" in document["description"]
        for reference in [*document["links"], *document["assets"].values()]:
            key = posixpath.normpath(f"{identity}/{reference['href']}")
            assert key in after or any(name.startswith(key + "/") for name in after), (
                identity,
                key,
            )
        assert after[f"{identity}/README.md"][0].decode() == catalog_text.readme(
            document["title"], document["description"], "collection.json"
        )
        originals = [
            link for link in document["links"] if link.get("title", "").startswith("Original ")
        ]
        copied_from = document["fri:copied_from"]
        if identity.startswith("future-risk-index/fri/"):
            assert originals and all(link["rel"] == "derived_from" for link in originals)
            assert all("href" in source for source in copied_from)
            assert "remain unchanged at their original paths" in document["description"]
        else:
            assert originals == []
            assert all(source["retired"] and "href" not in source for source in copied_from)
            assert "removed from their original combined paths" in document["description"]
    raw = json.loads(after[f"future-risk-index/loca2/raw-daily/{V1}/collection.json"][0])
    assert raw["assets"]["original-loca2"]["title"] == "historical_1950-2014.nc (raw source file)"
    assert raw["assets"]["original-loca2"]["href"] == "netcdf/historical_1950-2014.nc"
    assert raw["assets"]["original-loca2"]["file:checksum"].startswith("1220")
    prepared = json.loads(
        after[f"future-risk-index/loca2/prepared-histograms/{V1}/collection.json"][0]
    )
    assert prepared["assets"]["zarr-loca2_ssp245_LATE"]["title"] == (
        "Prepared daily-minimum-temperature histograms, SSP2-4.5 2070–2099 (Zarr)"
    )
    assert not any(key.startswith("original-") for key in prepared["assets"])
    assert (
        f"future-risk-index/loca2/prepared-histograms/{V1}/zarr/loca2_ssp245_LATE.zarr/values/0.0"
        in after
    )
    inputs = json.loads(after[f"future-risk-index/fri/model-inputs/{V2}/collection.json"][0])
    assert inputs["assets"]["tracts-loca2_weights.npz"]["href"] == "tracts/loca2_weights.npz"
    assert inputs["assets"]["counties-fuel_shares.csv"]["type"] == "text/csv"
    for dataset, legacy in catalog_text.LEGACY_FILES.items():
        catalog = json.loads(after[f"future-risk-index/{dataset}/catalog.json"][0])
        children = {link["href"] for link in catalog["links"] if link["rel"] == "child"}
        assert f"{legacy}/catalog.json" not in children
        assert children == {
            f"{file}/catalog.json"
            for d, file, _ in [identity.split("/")[1:] for identity in NEW]
            if d == dataset
        }
        assert f"future-risk-index/{dataset}/{legacy}/catalog.json" in after
    fri = json.loads(after["future-risk-index/fri/catalog.json"][0])
    assert {link["href"] for link in fri["links"] if link["rel"] == "child"} == {
        "counties/catalog.json",
        "tracts/catalog.json",
        "model-inputs/catalog.json",
    }

    for version, publishable, status in [(V1, True, "candidate"), (V2, False, "review")]:
        supplement = json.loads(after[f"_releases/{version}-split-layout.json"][0])
        assert (supplement["version"], supplement["publishable"], supplement["status"]) == (
            version,
            publishable,
            status,
        )
        assert supplement["derivedFrom"] == {
            "manifest": f"_releases/{version}.json",
            "sha256": hashlib.sha256(after[f"_releases/{version}.json"][0]).hexdigest(),
        }
        prefixes = tuple(f"{identity}/" for identity in NEW if identity.endswith(version))
        assert set(supplement["files"]) == {name for name in after if name.startswith(prefixes)}
        for name, spec in supplement["files"].items():
            assert spec == {
                "sha256": hashlib.sha256(after[name][0]).hexdigest(),
                "bytes": len(after[name][0]),
            }
    assert json.loads(after[f"_releases/{V1}-split-layout.json"][0])["datasetFiles"]["loca2"] == [
        "prepared-histograms",
        "raw-daily",
    ]
    for identity in NEW:
        file_catalog = json.loads(after[identity.rsplit("/", 1)[0] + "/catalog.json"][0])
        latest = [link for link in file_catalog["links"] if link["rel"] == "latest-version"]
        assert [link["href"] for link in latest] == [
            f"{identity.rsplit('/', 1)[1]}/collection.json"
        ]

    bucket.writes.clear()
    bucket.copies.clear()
    repeat = run(store, dry_run=False)
    assert bucket.writes == [] and bucket.copies == [] and bucket.snapshot() == after
    assert repeat["copyObjects"] == 0 and repeat["presentObjects"] == summary["copyObjects"]
    assert repeat["create"] == [] and repeat["replace"] == []

    text_rewrite = rewrite(
        GcsStore("gs://results", client=FakeClient(bucket)),
        dry_run=True,
        include_versions=True,
        pin_manifests=[],
        out=io.StringIO(),
    )
    assert not any(
        key.startswith(tuple(NEW)) or key.count("/") <= 3 for key in text_rewrite["update"]
    ), text_rewrite["update"]

    local = tmp_path / "migrated"
    for name, (data, _) in after.items():
        path = local / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
    from rashid import validate

    errors = [
        (finding.rule_id, str(finding.path))
        for finding in validate(local, data=False, schema=True).findings
        if finding.severity.value == "error"
    ]
    assert not [
        error
        for error in errors
        if error[0].startswith(("PTL-SCH", "PTL-LNK-001", "PTL-AST"))
        or (any(identity in error[1] for identity in NEW) and "PRO" not in error[0])
    ], errors


def test_keep_original_file_catalogs_option_keeps_legacy_children(fake):
    bucket, store = fake
    run(store, dry_run=False, keep_original_catalogs=True)
    catalog = json.loads(bucket.objects["future-risk-index/loca2/catalog.json"]["data"])
    assert {link["href"] for link in catalog["links"] if link["rel"] == "child"} == {
        "loca2/catalog.json",
        "raw-daily/catalog.json",
        "prepared-histograms/catalog.json",
    }


def test_existing_destination_with_other_bytes_stops_before_any_write(fake):
    bucket, store = fake
    target = f"future-risk-index/landfire/fbfm40/{V1}/{RAW['landfire']}"
    FakeBlob(bucket, target)._store(
        b"different", 0, metadata={}, cache_control=None, content_type=None
    )
    before = bucket.snapshot()
    with pytest.raises(ValueError, match="different bytes"):
        run(store, dry_run=False)
    assert bucket.snapshot() == before and bucket.copies == []


def test_source_that_differs_from_its_release_manifest_is_refused(fake):
    bucket, store = fake
    bucket.objects[f"future-risk-index/loca2/loca2/{V1}/{RAW['loca2']}"]["metadata"]["sha256"] = (
        "0" * 64
    )
    with pytest.raises(ValueError, match="differs from _releases/"):
        run(store, dry_run=True)
    assert bucket.writes == [] and bucket.copies == []


def test_anonymous_access_is_dry_run_only():
    with pytest.raises(SystemExit):
        layout_migrate.main(["--results-uri", "gs://results", "--anonymous"])


def delete(store, **kwargs):
    return layout_migrate.delete_originals(store, out=io.StringIO(), **kwargs)


def originals(names):
    return {name for name in names if name.startswith(layout_migrate.ORIGINAL_ROOTS)}


def test_delete_originals_before_the_migration_deletes_nothing(fake):
    bucket, store = fake
    before = bucket.snapshot()
    out = io.StringIO()
    with pytest.raises(ValueError, match="not safe to delete; none deleted"):
        layout_migrate.delete_originals(store, dry_run=False, out=out)
    assert bucket.snapshot() == before and bucket.deletes == []
    assert f"blocked future-risk-index/loca2/loca2/{V1}/{RAW['loca2']}: no verified copy" in (
        out.getvalue()
    )
    assert "blocked future-risk-index/loca2/loca2/catalog.json: still a child of loca2" in (
        out.getvalue()
    )


def test_delete_originals_dry_run_counts_verified_copies_and_uncopied_versions(fake):
    bucket, store = fake
    run(store, dry_run=False)
    before = bucket.snapshot()
    out = io.StringIO()
    summary = layout_migrate.delete_originals(store, dry_run=True, out=out)
    assert bucket.snapshot() == before and bucket.deletes == []
    old = originals(before)
    copied = {
        name
        for name in old
        if f"/{V1}/" in name
        and posixpath.basename(name) not in ("collection.json", *layout_migrate.GUIDES)
    }
    uncopied = {name for name in old if f"/{OLD}/" in name}
    assert summary["verifiedCopies"] == {
        "objects": len(copied),
        "bytes": sum(len(before[name][0]) for name in copied),
    }
    assert summary["uncopiedVersions"] == {
        OLD: {"objects": len(uncopied), "bytes": sum(len(before[name][0]) for name in uncopied)}
    }
    assert summary["delete"]["objects"] == len(old)
    assert summary["blocked"] == []
    assert f"delete future-risk-index/landfire/landfire/{V1}/{RAW['landfire']}#" in out.getvalue()


def test_delete_originals_removes_only_combined_originals_with_matching_generations(fake):
    bucket, store = fake
    run(store, dry_run=False)
    before = bucket.snapshot()
    summary = delete(store, dry_run=False)
    after = bucket.snapshot()
    removed = set(before) - set(after)
    assert removed == originals(before) and len(removed) == summary["delete"]["objects"]
    assert set(after) <= set(before)
    assert all(after[name] == before[name] for name in after)
    assert all(generation == before[name][1] for name, generation in bucket.deletes)
    assert not any(name.startswith(layout_migrate.KEPT_ROOTS) for name, _ in bucket.deletes)
    for identity in NEW:
        assert f"{identity}/collection.json" in after
    assert f"future-risk-index/fri/counties/{V2}/prepared/area_ids.json" in after
    assert "future-risk-index/loca2/catalog.json" in after
    assert delete(store, dry_run=True)["delete"]["objects"] == 0


def test_delete_originals_refuses_a_copy_whose_bytes_differ(fake):
    bucket, store = fake
    run(store, dry_run=False)
    target = f"future-risk-index/nex-gddp-fwi/raw-annual/{V1}/{RAW['nex-gddp-fwi']}"
    bucket.objects[target]["metadata"]["sha256"] = "0" * 64
    before = bucket.snapshot()
    with pytest.raises(ValueError, match="not safe to delete"):
        delete(store, dry_run=False)
    assert bucket.snapshot() == before and bucket.deletes == []


def test_delete_originals_refuses_while_the_dataset_still_links_the_combined_file(fake):
    bucket, store = fake
    run(store, dry_run=False, keep_original_catalogs=True)
    before = bucket.snapshot()
    with pytest.raises(ValueError, match="not safe to delete"):
        delete(store, dry_run=False)
    assert bucket.snapshot() == before and bucket.deletes == []


def test_delete_originals_is_its_own_command():
    with pytest.raises(SystemExit):
        layout_migrate.main(
            ["--results-uri", "gs://results", "--delete-originals", "--keep-original-file-catalogs"]
        )
