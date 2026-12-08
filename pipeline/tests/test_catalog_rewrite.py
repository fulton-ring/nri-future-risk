import hashlib
import io
import json
from pathlib import Path

import pytest

from fri_pipeline import catalog_text
from fri_pipeline.catalog_rewrite import GcsStore, LocalStore, rewrite
from fri_pipeline.current_publish import merge_catalog
from fri_pipeline.current_stage import parent_catalogs

LEGACY = (
    "County Future Risk Index reconstructed from FEMA's discontinued December 2024 archive.",
    "Future Risk Index results and reproducibility assets.",
    "NRI v1.20 review results.",
)
PAIRS = [
    ("fri", "counties"),
    ("fri", "tracts"),
    ("nri", "counties"),
    ("nri", "tracts"),
    ("census-boundaries", "counties"),
    ("census-boundaries", "tracts"),
    ("landfire", "landfire"),
    ("loca2", "loca2"),
    ("nex-gddp-cmip6", "nex-gddp-cmip6"),
    ("nex-gddp-fwi", "nex-gddp-fwi"),
]


def test_every_published_dataset_and_file_has_specific_text():
    identities = ["future-risk-index-results", "future-risk-index"]
    for dataset, file in PAIRS:
        identities += [f"future-risk-index/{dataset}", f"future-risk-index/{dataset}/{file}"]
    seen = set()
    for identity in identities:
        value = catalog_text.text(identity)
        assert value["title"] and value["title"] != identity.rsplit("/", 1)[-1]
        assert not any(legacy in value["description"] for legacy in LEGACY)
        if identity.count("/") == 2 and identity.split("/")[1] != identity.split("/")[2]:
            assert value["description"] not in seen, identity
        seen.add(value["description"])
    version = catalog_text.text("future-risk-index/loca2/loca2/v20261109T201655Z")
    assert version == catalog_text.text("future-risk-index/loca2/loca2")
    assert "minimum temperature" in version["title"]
    assert (
        "archive (NRI v1.19 baseline)"
        in catalog_text.text("future-risk-index/fri/counties/v20241205T000000Z")["description"]
    )
    with pytest.raises(KeyError):
        catalog_text.text("future-risk-index/unknown")


def test_split_layout_files_have_text_and_copied_versions_name_their_pins():
    from fri_pipeline.layout_migrate import check_moves

    descriptions = set()
    for identity in catalog_text.COPIED_VERSIONS:
        dataset, file = identity.split("/")[1:3]
        value = catalog_text.text(f"future-risk-index/{dataset}/{file}")
        assert value["title"] != catalog_text.text(f"future-risk-index/{dataset}")["title"]
        assert value["description"] not in descriptions
        descriptions.add(value["description"])
        assert "pinned by _releases/" in catalog_text.text(identity)["description"]
    assert (
        "pinned by"
        not in catalog_text.text("future-risk-index/loca2/raw-daily/v20270101T000000Z")[
            "description"
        ]
    )
    check_moves()


def test_prepared_and_raw_asset_titles_are_distinct():
    assert catalog_text.prepared_asset_title("loca2_ssp245_LATE") == (
        "Prepared daily-minimum-temperature histograms, SSP2-4.5 2070–2099 (Zarr)"
    )
    assert catalog_text.prepared_asset_title("monthly_pr_ssp585") == (
        "Prepared monthly mean precipitation, historical and SSP5-8.5 (Zarr)"
    )
    assert catalog_text.prepared_asset_title("fwi_historical_historical") == (
        "Prepared annual fire weather index, historical 1976–2005 (Zarr)"
    )
    assert catalog_text.source_asset_title("a.nc") == "a.nc (raw source file)"


def test_writers_use_the_catalog_text_table(tmp_path):
    from fri_pipeline.current_results import write_catalog

    write_catalog(
        tmp_path,
        "v20261111",
        {
            (dataset, file): {"bbox": [-125, 24, -66, 50], "assets": {}}
            for dataset, file in PAIRS
            if file in ("counties", "tracts")
        },
    )
    for path in [*tmp_path.rglob("catalog.json"), *tmp_path.rglob("collection.json")]:
        value = json.loads(path.read_text())
        assert {key: value[key] for key in ("title", "description")} == catalog_text.text(
            value["id"]
        )
        for link in value["links"]:
            if link["rel"] == "child" and link["href"].endswith("catalog.json"):
                child = link["href"].split("/")[0]
                identity = (
                    child
                    if value["id"] == "future-risk-index-results"
                    else (f"{value['id']}/{child}")
                )
                assert link["title"] == catalog_text.text(identity)["title"]
        readme = (path.parent / "README.md").read_text()
        assert readme == catalog_text.readme(value["title"], value["description"], path.name)
        assert readme == (path.parent / "AGENTS.md").read_text()


def test_merge_and_staging_catalogs_replace_stale_generic_text():
    stale = {
        "id": "future-risk-index/nri",
        "title": "nri",
        "description": LEGACY[1],
        "links": [{"rel": "child", "href": "counties/catalog.json", "title": "counties"}],
    }
    merged = merge_catalog(stale, stale)
    assert merged["title"] == "FEMA National Risk Index v1.20 baseline"
    assert merged["description"] == catalog_text.text("future-risk-index/nri")["description"]
    catalogs = parent_catalogs([{"id": "future-risk-index/census-boundaries/tracts/v1"}])
    dataset = catalogs["future-risk-index/census-boundaries/catalog.json"]
    assert dataset["title"] == "Census cartographic boundaries"
    assert dataset["links"][-1]["title"] == "Census cartographic boundaries — census tracts"
    file = catalogs["future-risk-index/census-boundaries/tracts/catalog.json"]
    assert file["links"][-1]["title"] == "v1"


def compact(value):
    return json.dumps(value, separators=(",", ":")) + "\n"


def legacy_bucket(root: Path):
    """A results tree with the pre-fix text, one pinned version and one unpinned version."""
    from fri_pipeline.current_results import write_catalog
    from fri_pipeline.results import asset

    file_catalogs = ("fri/counties", "loca2/loca2")
    first = {}
    for version in ("v20241205T000000Z", "v20261111T211638Z"):
        folder = root / "future-risk-index/fri/counties" / version
        folder.mkdir(parents=True)
        (folder / "data.parquet").write_bytes(b"exact data " + version.encode())
        write_catalog(
            root,
            version,
            {
                ("fri", "counties"): {
                    "bbox": [-125, 24, -66, 50],
                    "assets": {
                        "data": asset(folder / "data.parquet", folder, "Data", "application/x")
                    },
                },
                ("loca2", "loca2"): {"bbox": [-125, 24, -66, 50], "assets": {}},
            },
        )
        for name in file_catalogs:
            path = root / "future-risk-index" / name / "catalog.json"
            current = json.loads(path.read_text())
            if name in first:
                path.write_text(compact(merge_catalog(first[name], current)))
            first[name] = current
    for path in [*root.rglob("catalog.json"), *root.rglob("collection.json")]:
        value = json.loads(path.read_text())
        value["title"] = value["id"].rsplit("/", 1)[-1]
        value["description"] = LEGACY[0]
        path.write_text(compact(value))
        for name in ("README.md", "AGENTS.md"):
            (path.parent / name).write_text(f"# {value['title']}\n\n{LEGACY[0]}\n")
    pinned = "future-risk-index/fri/counties/v20261111T211638Z"
    receipt = {
        "files": {
            f"{pinned}/{name}": {
                "sha256": hashlib.sha256((root / pinned / name).read_bytes()).hexdigest()
            }
            for name in ("collection.json", "README.md", "AGENTS.md", "data.parquet")
        }
    }
    (root / "_releases").mkdir()
    (root / "_releases/v20261111T211638Z.json").write_text(compact(receipt))
    return pinned


def snapshot(root: Path):
    return {p.relative_to(root).as_posix(): p.read_bytes() for p in root.rglob("*") if p.is_file()}


def test_rewrite_dry_run_apply_and_repeat_are_safe(tmp_path):
    pinned = legacy_bucket(tmp_path)
    before = snapshot(tmp_path)
    store = LocalStore(tmp_path)
    out = io.StringIO()
    summary = rewrite(store, dry_run=True, include_versions=True, pin_manifests=[], out=out)
    assert snapshot(tmp_path) == before
    assert '+  "title": "Future Risk Index results"' in out.getvalue()
    assert f"# skip {pinned}/collection.json: hash recorded by _releases/" in out.getvalue()
    assert {item["key"] for item in summary["pinned"]} == {
        f"{pinned}/{name}" for name in ("collection.json", "README.md", "AGENTS.md")
    }
    unpinned = "future-risk-index/fri/counties/v20241205T000000Z"
    assert f"{unpinned}/collection.json" in summary["update"]

    applied = rewrite(store, dry_run=False, include_versions=True, pin_manifests=[])
    assert applied["update"] == summary["update"]
    after = snapshot(tmp_path)
    changed = {key for key in before if before[key] != after[key]}
    assert changed == set(summary["update"])
    for key in changed:
        assert Path(key).name in ("catalog.json", "collection.json", "README.md", "AGENTS.md")
        if key.endswith(".json"):
            old, new = json.loads(before[key]), json.loads(after[key])
            assert old.get("assets") == new.get("assets")
            assert {k: v for k, v in old.items() if k not in ("title", "description", "links")} == {
                k: v for k, v in new.items() if k not in ("title", "description", "links")
            }
    for name in ("collection.json", "README.md", "AGENTS.md"):
        assert after[f"{pinned}/{name}"] == before[f"{pinned}/{name}"]
    assert after["_releases/v20261111T211638Z.json"] == before["_releases/v20261111T211638Z.json"]
    version = json.loads(after[f"{unpinned}/collection.json"])
    assert version["description"] == catalog_text.text(version["id"])["description"]
    file_catalog = json.loads(after["future-risk-index/fri/counties/catalog.json"])
    assert {link["title"] for link in file_catalog["links"] if link["rel"] == "child"} == {
        "v20241205T000000Z",
        "v20261111T211638Z",
    }

    repeat = rewrite(store, dry_run=False, include_versions=True, pin_manifests=[])
    assert repeat["update"] == [] and snapshot(tmp_path) == after
    from fri_pipeline.current_results import validate_catalog_tree

    validate_catalog_tree(tmp_path)


def test_rewrite_skips_versions_unless_requested(tmp_path):
    legacy_bucket(tmp_path)
    summary = rewrite(LocalStore(tmp_path), dry_run=True, pin_manifests=[], out=io.StringIO())
    assert not any("/v2" in key for key in summary["update"])
    assert summary["pinned"] == []


class FakeBlob:
    def __init__(self, bucket, name):
        self.bucket, self.name = bucket, name
        self.metadata = None
        self.cache_control = None
        self.content_type = None
        self.content_encoding = None
        self.generation = None

    def download_as_bytes(self, if_generation_match):
        assert if_generation_match == self.generation
        return self.bucket.objects[self.name][0]

    def upload_from_string(self, data, content_type, if_generation_match):
        current = self.bucket.objects.get(self.name)
        assert current and current[1] == if_generation_match
        self.bucket.writes.append((self.name, content_type, dict(self.metadata)))
        self.bucket.objects[self.name] = (data, current[1] + 1, self.metadata)


class FakeBucket:
    def __init__(self, objects):
        self.objects = {key: (data, 1, {"sha256": "old"}) for key, data in objects.items()}
        self.writes = []

    def get_blob(self, name):
        if name not in self.objects:
            return None
        blob = FakeBlob(self, name)
        blob.generation = self.objects[name][1]
        blob.metadata = self.objects[name][2]
        blob.content_type = "application/json" if name.endswith(".json") else None
        return blob

    def blob(self, name):
        return FakeBlob(self, name)


class FakeClient:
    def __init__(self, bucket):
        self._bucket = bucket

    def bucket(self, name):
        assert name == "results"
        return self._bucket

    def list_blobs(self, name, prefix):
        return [
            FakeBlob(self._bucket, key) for key in self._bucket.objects if key.startswith(prefix)
        ]


def test_gcs_rewrite_is_conditional_and_records_new_digests(tmp_path):
    legacy_bucket(tmp_path)
    bucket = FakeBucket(
        {
            p.relative_to(tmp_path).as_posix(): p.read_bytes()
            for p in tmp_path.rglob("*")
            if p.is_file()
        }
    )
    store = GcsStore("gs://results", client=FakeClient(bucket))
    dry = rewrite(store, dry_run=True, include_versions=True, pin_manifests=[], out=io.StringIO())
    assert bucket.writes == []
    rewrite(store, dry_run=False, include_versions=True, pin_manifests=[], out=io.StringIO())
    assert [name for name, _, _ in bucket.writes] != []
    assert {name for name, _, _ in bucket.writes} == set(dry["update"])
    for name, content_type, metadata in bucket.writes:
        data = bucket.objects[name][0]
        assert metadata["sha256"] == hashlib.sha256(data).hexdigest()
        assert content_type == ("application/json" if name.endswith(".json") else "text/markdown")
    assert not any("data.parquet" in name or "_releases" in name for name, _, _ in bucket.writes)
