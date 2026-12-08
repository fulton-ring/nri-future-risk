"""Copy published versions into the split raw/prepared file layout; change no existing data.

Raw source files, prepared Zarr stores and model inputs that were published together under one
file per dataset get their own files, reusing the published version IDs:

    loca2/loca2/V/netcdf/          -> loca2/raw-daily/V/netcdf/
    loca2/loca2/V/zarr/            -> loca2/prepared-histograms/V/zarr/
    nex-gddp-cmip6/nex-gddp-cmip6/ -> nex-gddp-cmip6/raw-daily/, prepared-monthly-means/
    nex-gddp-fwi/nex-gddp-fwi/     -> nex-gddp-fwi/raw-annual/, prepared-annual/
    landfire/landfire/V/geotiff/   -> landfire/fbfm40/V/geotiff/
    fri/{counties,tracts}/V/prepared/ -> fri/model-inputs/V/{counties,tracts}/

Objects are copied server-side and verified by size, CRC32C, MD5 and recorded SHA-256. Every
new object, including the new collection.json, README.md and AGENTS.md, is created only if
absent. Dataset catalog.json files (and their README.md/AGENTS.md) are the only existing objects
replaced, conditional on the generation that was read, so navigation lists only the new files.
Original objects and the documents pinned by release manifests stay byte-for-byte unchanged.
"""

import argparse
import copy
import hashlib
import json
import sys
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from pathlib import Path, PurePosixPath

from .catalog_rewrite import default_pin_manifests, encode, version_document
from .catalog_text import (
    COLLECTION,
    COPIED_VERSIONS,
    LEGACY_FILES,
    file_text,
    model_input_title,
    prepared_asset_title,
    readme,
    source_asset_title,
    text,
)
from .current_publish import merge_catalog
from .current_results import input_media_type, portolan_validator
from .results import FILE_EXTENSION, PORTOLAN, PREPARED_FILES, RAW_FILES, VERSION_EXTENSION

SOURCE_VERSION = "v20261109T201655Z"
RESULTS_VERSION = "v20261111T211638Z"
SHARED = ("LICENSE.md", "metadata/source_manifest.json", "metadata/analysis-counties.png")
GUIDES = ("README.md", "AGENTS.md")


@dataclass(frozen=True)
class Move:
    """One new file version and the source paths, relative to old versions, copied into it."""

    dataset: str
    file: str
    version: str
    sources: tuple  # ((old file, {old relative path or prefix/: new relative path}), ...)

    @property
    def identity(self):
        return f"{COLLECTION}/{self.dataset}/{self.file}/{self.version}"


def source_moves():
    moves = []
    for dataset, legacy in LEGACY_FILES.items():
        kinds = [(RAW_FILES[dataset], "geotiff/" if dataset == "landfire" else "netcdf/")]
        if dataset in PREPARED_FILES:
            kinds.append((PREPARED_FILES[dataset], "zarr/"))
        for file, folder in kinds:
            paths = {folder: folder, **{name: name for name in SHARED}}
            moves.append(Move(dataset, file, SOURCE_VERSION, ((legacy, paths),)))
    return moves


MOVES = (
    *source_moves(),
    Move(
        "fri",
        "model-inputs",
        RESULTS_VERSION,
        (
            ("counties", {"prepared/": "counties/", "LICENSE.md": "LICENSE.md"}),
            ("tracts", {"prepared/": "tracts/"}),
        ),
    ),
)


def source_collection(move, old_file):
    return f"{COLLECTION}/{move.dataset}/{old_file}/{move.version}"


def check_moves():
    """The copy table here and the version notes in catalog_text must name the same sources."""
    expected = {
        move.identity: tuple(source_collection(move, old) for old, _ in move.sources)
        for move in MOVES
    }
    recorded = {identity: sources for identity, (sources, _) in COPIED_VERSIONS.items()}
    if expected != recorded:
        raise AssertionError("catalog_text.COPIED_VERSIONS differs from the migration table")


def map_path(relative, paths):
    for source, target in paths.items():
        if source.endswith("/") and relative.startswith(source):
            return target + relative[len(source) :]
        if relative == source:
            return target
    return None


class Bucket:
    """The results bucket under an optional prefix; writes are generation-conditional."""

    def __init__(self, uri, client=None, anonymous=False):
        from .storage import split_prefix

        self.bucket_name, prefix = split_prefix(uri)
        self.prefix = f"{prefix.strip('/')}/" if prefix.strip("/") else ""
        if client is None:
            from google.cloud import storage

            client = storage.Client.create_anonymous_client() if anonymous else storage.Client()
        self.client = client
        self.bucket = client.bucket(self.bucket_name)

    def list(self, prefix):
        return {
            blob.name[len(self.prefix) :]: blob
            for blob in self.client.list_blobs(self.bucket_name, prefix=self.prefix + prefix)
        }

    def get(self, key):
        return self.bucket.get_blob(self.prefix + key)

    def read(self, key):
        blob = self.get(key)
        if blob is None:
            return None, None
        if blob.content_encoding:
            raise ValueError(f"Refusing to read an encoded object: {key}")
        return blob.download_as_bytes(if_generation_match=blob.generation), blob

    def put(self, key, data, *, generation, cache_control=None, metadata=None):
        """Create (generation 0) or replace exactly the generation that was read."""
        target = self.bucket.blob(self.prefix + key)
        target.metadata = {**(metadata or {}), "sha256": hashlib.sha256(data).hexdigest()}
        target.cache_control = cache_control
        target.upload_from_string(
            data,
            content_type="application/json" if key.endswith(".json") else "text/markdown",
            if_generation_match=generation,
        )

    def copy(self, source, key):
        target = self.bucket.blob(self.prefix + key)
        token = None
        while True:
            token, _, _ = target.rewrite(
                source,
                token=token,
                if_generation_match=0,
                if_source_generation_match=int(source.generation),
            )
            if token is None:
                break
        target.reload()
        return target


def same_bytes(target, source, sha):
    return (
        target.size == source.size
        and target.crc32c == source.crc32c
        and (source.md5_hash is None or target.md5_hash == source.md5_hash)
        and (target.metadata or {}).get("sha256") == sha
    )


def load_manifests(bucket, extra=None):
    """Map each object key to every release manifest entry that pins its bytes."""
    from .snapshot import ROOT

    pins = {}

    def add(manifest, label):
        for key, spec in manifest.get("files", {}).items():
            pins.setdefault(key, []).append((label, spec))

    for key in sorted(bucket.list("_releases/")):
        if key.endswith(".json"):
            add(json.loads(bucket.read(key)[0]), key)
    for path in default_pin_manifests() if extra is None else extra:
        path = Path(path).resolve()
        label = path.relative_to(ROOT) if path.is_relative_to(ROOT) else path
        add(json.loads(path.read_text()), str(label))
    return pins


@dataclass
class Plan:
    copies: list = field(default_factory=list)
    present: list = field(default_factory=list)
    creates: list = field(default_factory=list)
    replaces: list = field(default_factory=list)
    unchanged: list = field(default_factory=list)
    pinned: dict = field(default_factory=dict)

    def summary(self):
        targets = {}
        for kind, items in (("copy", self.copies), ("present", self.present)):
            for item in items:
                row = targets.setdefault(
                    item["identity"],
                    {"copyObjects": 0, "copyBytes": 0, "presentObjects": 0, "presentBytes": 0},
                )
                row[f"{kind}Objects"] += 1
                row[f"{kind}Bytes"] += item["bytes"]
        return {
            "targets": dict(sorted(targets.items())),
            "copyObjects": len(self.copies),
            "copyBytes": sum(item["bytes"] for item in self.copies),
            "presentObjects": len(self.present),
            "create": [item["key"] for item in self.creates],
            "replace": [item["key"] for item in self.replaces],
            "unchanged": len(self.unchanged),
            "pinnedUntouched": {key: sorted(set(v)) for key, v in sorted(self.pinned.items())},
        }


def checksum(spec):
    return "1220" + spec["sha256"]


def new_asset(move, level, old_key, old_asset, new_relative):
    value = copy.deepcopy(old_asset)
    value["href"] = new_relative + ("/" if old_asset["href"].endswith("/") else "")
    name = PurePosixPath(new_relative).name
    if move.file == "model-inputs":
        value.update(
            title=model_input_title(level, name), type=input_media_type(name), roles=["data"]
        )
    elif new_relative.startswith("zarr/"):
        value["title"] = prepared_asset_title(name.removesuffix(".zarr"))
    elif old_key.startswith("original-"):
        value["title"] = source_asset_title(name)
    return value


def build_plan(bucket, pin_manifests=None, keep_original_catalogs=False):
    check_moves()
    validator = portolan_validator()
    plan = Plan()
    pins = load_manifests(bucket, pin_manifests)
    documents = {}

    def pinned_spec(key, blob):
        sha = (blob.metadata or {}).get("sha256")
        for label, spec in pins.get(key, ()):
            if spec["bytes"] != blob.size or spec["sha256"] != sha:
                raise ValueError(f"{key} differs from {label}")
        if not sha:
            raise ValueError(f"{key} has no recorded SHA-256")
        return {"sha256": sha, "bytes": blob.size}

    def document(key, value, *, cache_control=None, create_only=True):
        data = value if isinstance(value, bytes) else encode(value)
        if key.endswith(".json") and not isinstance(value, bytes):
            validator.validate(value)
        existing, blob = bucket.read(key)
        if existing != data and (key in pins and version_document(key) or key in manifests):
            raise AssertionError(f"Refusing to write a pinned document: {key}")
        if existing == data:
            plan.unchanged.append(key)
        elif existing is None:
            plan.creates.append({"key": key, "data": data, "generation": 0, "cache": cache_control})
        elif create_only:
            raise ValueError(f"{key} already exists with different content; it is never replaced")
        else:
            plan.replaces.append(
                {
                    "key": key,
                    "data": data,
                    "generation": blob.generation,
                    "cache": blob.cache_control,
                    "metadata": blob.metadata,
                }
            )
        documents[key] = data

    manifests = {label for entries in pins.values() for label, _ in entries}
    files = {}
    releases = {}
    for move in MOVES:
        target_folder = move.identity
        existing = bucket.list(target_folder + "/")
        assets, copied, sources, cache = {}, {}, [], None
        extent = providers = status = None
        for old_file, paths in move.sources:
            old_folder = source_collection(move, old_file)
            old_key = f"{old_folder}/collection.json"
            data, old_blob = bucket.read(old_key)
            if data is None:
                raise ValueError(f"Missing original collection: {old_key}")
            old = json.loads(data)
            manifests = sorted({label for label, _ in pins.get(old_key, ())})
            for name in ("collection.json", *GUIDES):
                if f"{old_folder}/{name}" in pins:
                    plan.pinned.setdefault(f"{old_folder}/{name}", []).extend(
                        label for label, _ in pins[f"{old_folder}/{name}"]
                    )
            missing = set(COPIED_VERSIONS[move.identity][1]) - set(manifests)
            if missing:
                raise ValueError(f"{old_key} is not pinned by {sorted(missing)}")
            sources.append((old_folder, manifests))
            cache = cache or old_blob.cache_control
            extent = extent or old["extent"]
            providers = providers or old["providers"]
            status = status or old.get("fri:publication_status")
            level = old_file if move.file == "model-inputs" else None
            for relative, blob in sorted(bucket.list(old_folder + "/").items()):
                relative = relative[len(old_folder) + 1 :]
                target = map_path(relative, paths)
                if target is None:
                    continue
                spec = pinned_spec(f"{old_folder}/{relative}", blob)
                key = f"{target_folder}/{target}"
                if key in copied:
                    raise ValueError(f"Copied paths collide: {key}")
                copied[key] = spec
                item = {
                    "identity": move.identity,
                    "source": blob,
                    "key": key,
                    "sha256": spec["sha256"],
                    "bytes": spec["bytes"],
                }
                current = existing.get(key)
                if current is None:
                    plan.copies.append(item)
                elif same_bytes(current, blob, spec["sha256"]):
                    plan.present.append(item)
                else:
                    raise ValueError(f"Destination already contains different bytes: {key}")
            for asset_key, value in old["assets"].items():
                target = map_path(value["href"].rstrip("/"), paths)
                if target is None:
                    continue
                prefix = f"{target_folder}/{target}"
                if not any(key == prefix or key.startswith(prefix + "/") for key in copied):
                    raise ValueError(f"Asset {asset_key} of {old_key} has no copied objects")
                name = f"{level}-{asset_key}" if level else asset_key
                assets[name] = new_asset(move, level, asset_key, value, target)
            if "metadata/source_manifest.json" in paths:
                spec = copied[f"{target_folder}/metadata/source_manifest.json"]
                assets["source-manifest"] = {
                    "href": "metadata/source_manifest.json",
                    "type": "application/json",
                    "title": "Source manifest of the original combined version",
                    "roles": ["metadata"],
                    "file:size": spec["bytes"],
                    "file:checksum": checksum(spec),
                }
        covered = {"LICENSE.md"} | {value["href"].rstrip("/") for value in assets.values()}
        for key in copied:
            relative = key[len(target_folder) + 1 :]
            if not any(relative == href or relative.startswith(href + "/") for href in covered):
                raise ValueError(f"Copied object is not cataloged: {key}")
        links = [
            {"rel": "root", "href": "../../../../catalog.json", "type": "application/json"},
            {"rel": "self", "href": "collection.json", "type": "application/json"},
            {"rel": "agents", "href": "AGENTS.md", "type": "text/markdown"},
            {"rel": "describedby", "href": "README.md", "type": "text/markdown"},
            {"rel": "parent", "href": "../catalog.json", "type": "application/json"},
            {"rel": "license", "href": "LICENSE.md", "type": "text/markdown"},
        ]
        if move.file in PREPARED_FILES.values():
            raw = RAW_FILES[move.dataset]
            links.append(
                {
                    "rel": "derived_from",
                    "href": f"../../{raw}/{move.version}/collection.json",
                    "type": "application/json",
                    "title": file_text(move.dataset, raw)["title"],
                }
            )
        for old_folder, manifests in sources:
            links.append(
                {
                    "rel": "derived_from",
                    "href": "../../" + "/".join(old_folder.split("/")[2:]) + "/collection.json",
                    "type": "application/json",
                    "title": f"Original {old_folder} (pinned by {', '.join(manifests)})",
                }
            )
        meta = text(move.identity)
        collection = {
            "stac_version": "1.1.0",
            "stac_extensions": [PORTOLAN, FILE_EXTENSION, VERSION_EXTENSION],
            "type": "Collection",
            "id": move.identity,
            **meta,
            "license": "other",
            "version": move.version,
            "fri:publication_status": status,
            "fri:copied_from": [
                {
                    "href": "../../" + "/".join(folder.split("/")[2:]) + "/collection.json",
                    "pinnedBy": manifests,
                }
                for folder, manifests in sources
            ],
            "extent": extent,
            "providers": providers,
            "assets": assets,
            "links": links,
        }
        document(f"{target_folder}/collection.json", collection, cache_control=cache)
        for guide in GUIDES:
            body = readme(meta["title"], meta["description"], "collection.json").encode()
            document(f"{target_folder}/{guide}", body, cache_control=cache)
        files.setdefault((move.dataset, move.file), []).append(move.version)
        release = releases.setdefault(move.version, {"files": {}, "datasetFiles": {}, "status": []})
        release["files"].update(copied)
        for name in ("collection.json", *GUIDES):
            data = documents[f"{target_folder}/{name}"]
            release["files"][f"{target_folder}/{name}"] = {
                "sha256": hashlib.sha256(data).hexdigest(),
                "bytes": len(data),
            }
        release["datasetFiles"].setdefault(move.dataset, []).append(move.file)
        release["status"].append(status)

    for (dataset, file), versions in files.items():
        identity = f"{COLLECTION}/{dataset}/{file}"
        folder = identity
        incoming = {
            "stac_version": "1.1.0",
            "stac_extensions": [PORTOLAN],
            "type": "Catalog",
            "id": identity,
            **text(identity),
            "links": [
                {"rel": "root", "href": "../../../catalog.json", "type": "application/json"},
                {"rel": "self", "href": "catalog.json", "type": "application/json"},
                {"rel": "agents", "href": "AGENTS.md", "type": "text/markdown"},
                {"rel": "describedby", "href": "README.md", "type": "text/markdown"},
                {"rel": "parent", "href": "../catalog.json", "type": "application/json"},
                *(
                    {
                        "rel": "child",
                        "href": f"{version}/collection.json",
                        "type": "application/json",
                        "title": version,
                    }
                    for version in versions
                ),
            ],
        }
        prior, blob = bucket.read(f"{folder}/catalog.json")
        merged = merge_catalog(json.loads(prior) if prior else None, incoming)
        dataset_blob = bucket.get(f"{COLLECTION}/{dataset}/catalog.json")
        cache = blob.cache_control if blob else dataset_blob and dataset_blob.cache_control
        document(f"{folder}/catalog.json", merged, cache_control=cache, create_only=False)
        meta = text(identity)
        for guide in GUIDES:
            if bucket.get(f"{folder}/{guide}") is None:
                body = readme(meta["title"], meta["description"], "catalog.json").encode()
                document(f"{folder}/{guide}", body, cache_control=cache)

    for dataset in dict.fromkeys(dataset for dataset, _ in files):
        identity = f"{COLLECTION}/{dataset}"
        key = f"{identity}/catalog.json"
        data, blob = bucket.read(key)
        if data is None:
            raise ValueError(f"Missing dataset catalog: {key}")
        catalog = json.loads(data)
        if catalog.get("id") != identity:
            raise ValueError(f"Unexpected catalog identity in {key}")
        legacy = None
        if dataset in LEGACY_FILES and not keep_original_catalogs:
            legacy = f"{LEGACY_FILES[dataset]}/catalog.json"
        children = [
            link
            for link in catalog["links"]
            if link.get("rel") == "child" and link["href"] != legacy
        ]
        hrefs = {link["href"] for link in children}
        for owner, file in files:
            if owner == dataset and f"{file}/catalog.json" not in hrefs:
                children.append(
                    {
                        "rel": "child",
                        "href": f"{file}/catalog.json",
                        "type": "application/json",
                        "title": text(f"{identity}/{file}")["title"],
                    }
                )
        updated = {
            **catalog,
            **text(identity),
            "links": [link for link in catalog["links"] if link.get("rel") != "child"]
            + sorted(children, key=lambda link: link["href"]),
        }
        document(key, updated, create_only=False)
        meta = text(identity)
        for guide in GUIDES:
            guide_key = f"{identity}/{guide}"
            body = readme(meta["title"], meta["description"], "catalog.json").encode()
            if bucket.get(guide_key) is not None:
                document(guide_key, body, create_only=False)

    for version, release in releases.items():
        original_key = f"_releases/{version}.json"
        data, _ = bucket.read(original_key)
        if data is None:
            raise ValueError(f"Missing release manifest: {original_key}")
        original = json.loads(data)
        if original.get("version") != version:
            raise ValueError(f"Unexpected release identity in {original_key}")
        statuses = set(release["status"])
        if original.get("status") is None and len(statuses) != 1:
            raise ValueError(f"Copied collections of {version} disagree on publication status")
        supplement = {
            "schemaVersion": 1,
            "collection": COLLECTION,
            "version": version,
            "layout": "split-raw-prepared",
            "publishable": original["publishable"],
            "status": original.get("status") or statuses.pop(),
            "derivedFrom": {
                "manifest": original_key,
                "sha256": hashlib.sha256(data).hexdigest(),
            },
            "datasetFiles": {
                dataset: sorted(names) for dataset, names in release["datasetFiles"].items()
            },
            "files": dict(sorted(release["files"].items())),
        }
        body = (json.dumps(supplement, indent=2, ensure_ascii=False) + "\n").encode()
        document(f"_releases/{version}-split-layout.json", body)
    return plan


def apply(bucket, plan, workers=16):
    def copy_one(item):
        source = item["source"]
        target = bucket.copy(source, item["key"])
        if not same_bytes(target, source, item["sha256"]):
            raise ValueError(f"Copy integrity failed: {item['key']}")

    with ThreadPoolExecutor(workers) as pool:
        list(pool.map(copy_one, plan.copies))
    # Version documents, file catalogs, dataset catalogs, then the release supplements.
    for item in sorted(
        plan.creates + plan.replaces, key=lambda item: -len(PurePosixPath(item["key"]).parts)
    ):
        bucket.put(
            item["key"],
            item["data"],
            generation=item["generation"],
            cache_control=item["cache"],
            metadata=item.get("metadata"),
        )


def migrate(
    bucket,
    *,
    dry_run=True,
    pin_manifests=None,
    keep_original_catalogs=False,
    workers=16,
    out=sys.stdout,
):
    plan = build_plan(bucket, pin_manifests, keep_original_catalogs)
    summary = plan.summary()
    out.write("target\tcopy objects\tcopy bytes\talready present\n")
    for identity, row in summary["targets"].items():
        out.write(
            f"{identity}\t{row['copyObjects']}\t{row['copyBytes']}\t{row['presentObjects']}\n"
        )
    for item in plan.creates:
        out.write(f"create {item['key']}\n")
    for item in plan.replaces:
        out.write(f"replace {item['key']} (if generation {item['generation']})\n")
    for key, manifests in summary["pinnedUntouched"].items():
        out.write(f"# untouched {key}: pinned by {', '.join(manifests)}\n")
    if not dry_run:
        apply(bucket, plan, workers)
    return {"dryRun": dry_run, **summary}


def main(argv=None):
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    parser.add_argument("--results-uri", required=True, help="gs://bucket[/prefix]")
    parser.add_argument("--dry-run", action="store_true", help="Print the plan; write nothing")
    parser.add_argument(
        "--anonymous", action="store_true", help="Read a public bucket without credentials"
    )
    parser.add_argument(
        "--keep-original-file-catalogs",
        action="store_true",
        help="Keep linking loca2/loca2 and the other combined file catalogs from their datasets",
    )
    parser.add_argument("--workers", type=int, default=16)
    parser.add_argument(
        "--pin-manifest",
        action="append",
        type=Path,
        help="Extra manifest whose files are pinned (default: releases/reviews/*/*.json)",
    )
    args = parser.parse_args(argv)
    if args.anonymous and not args.dry_run:
        parser.error("--anonymous is read-only; use it with --dry-run")
    bucket = Bucket(args.results_uri, anonymous=args.anonymous)
    pins = args.pin_manifest
    if pins is not None:
        pins = [*default_pin_manifests(), *pins]
    summary = migrate(
        bucket,
        dry_run=args.dry_run,
        pin_manifests=pins,
        keep_original_catalogs=args.keep_original_file_catalogs,
        workers=args.workers,
    )
    print(json.dumps(summary, indent=2))


if __name__ == "__main__":
    main()
