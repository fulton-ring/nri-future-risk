"""Rewrite catalog titles, descriptions and READMEs of published versions in place.

Only catalog.json, collection.json, README.md and AGENTS.md are read or written. Data assets,
LICENSE.md, release manifests and every asset entry (including file:checksum) are never changed.
Version documents recorded by a release manifest (_releases/*.json or a committed review
receipt) are reported and skipped: staging verifies their exact bytes against that manifest.
"""

import argparse
import copy
import difflib
import hashlib
import json
import re
import sys
from pathlib import Path, PurePosixPath

from .catalog_text import COLLECTION, ROOT_ID, has_text, readme, text

DOCUMENTS = ("catalog.json", "collection.json", "README.md", "AGENTS.md")
GUIDES = ("README.md", "AGENTS.md")
MEDIA = {".json": "application/json", ".md": "text/markdown"}
SLUG = re.compile(r"[a-z0-9][a-z0-9-]*")
VERSION = re.compile(r"v[0-9A-Za-z-]{1,62}")


class LocalStore:
    """A local copy of a results bucket; tokens are content hashes."""

    def __init__(self, root):
        self.root = Path(root).resolve()

    def _path(self, key):
        path = (self.root / key).resolve()
        if not path.is_relative_to(self.root):
            raise ValueError(f"Key escapes the results root: {key}")
        return path

    def read(self, key):
        path = self._path(key)
        if not path.is_file():
            return None
        data = path.read_bytes()
        return data, hashlib.sha256(data).hexdigest()

    def write(self, key, data, token):
        path = self._path(key)
        if hashlib.sha256(path.read_bytes()).hexdigest() != token:
            raise ValueError(f"Document changed during rewrite: {key}")
        path.write_bytes(data)

    def manifests(self):
        return sorted(
            p.relative_to(self.root).as_posix() for p in self.root.glob("_releases/*.json")
        )


class GcsStore:
    """A results bucket prefix; every write is conditional on the generation that was read."""

    def __init__(self, uri, client=None):
        from .storage import split_prefix

        self.bucket_name, prefix = split_prefix(uri)
        self.prefix = f"{prefix.strip('/')}/" if prefix.strip("/") else ""
        if client is None:
            from google.cloud import storage

            client = storage.Client()
        self.client = client
        self.bucket = client.bucket(self.bucket_name)

    def read(self, key):
        blob = self.bucket.get_blob(self.prefix + key)
        if blob is None:
            return None
        if blob.content_encoding:
            raise ValueError(f"Refusing to rewrite an encoded object: {key}")
        return blob.download_as_bytes(if_generation_match=blob.generation), blob

    def write(self, key, data, blob):
        target = self.bucket.blob(self.prefix + key)
        target.metadata = {**(blob.metadata or {}), "sha256": hashlib.sha256(data).hexdigest()}
        target.cache_control = blob.cache_control
        target.upload_from_string(
            data,
            content_type=blob.content_type or MEDIA[PurePosixPath(key).suffix],
            if_generation_match=blob.generation,
        )

    def manifests(self):
        return sorted(
            blob.name[len(self.prefix) :]
            for blob in self.client.list_blobs(self.bucket_name, prefix=self.prefix + "_releases/")
            if blob.name.endswith(".json")
        )


def version_document(name):
    parts = PurePosixPath(name).parts
    return len(parts) == 5 and parts[0] == COLLECTION and parts[4] in DOCUMENTS


def default_pin_manifests():
    from .snapshot import ROOT

    return sorted((ROOT / "releases/reviews").glob("*/*.json"))


def load_pins(store, extra=()):
    """Map each version document to the manifests that record its exact hash."""
    pins = {}

    def add(manifest, source):
        for name in manifest.get("files", {}) if isinstance(manifest, dict) else ():
            if version_document(name):
                pins.setdefault(name, []).append(source)

    for key in store.manifests():
        add(json.loads(store.read(key)[0]), key)
    from .snapshot import ROOT

    for path in extra:
        path = Path(path).resolve()
        label = path.relative_to(ROOT) if path.is_relative_to(ROOT) else path
        add(json.loads(path.read_text()), str(label))
    return pins


def encode(document):
    return (json.dumps(document, separators=(",", ":"), allow_nan=False) + "\n").encode()


def child_identity(identity, href):
    match = re.fullmatch(r"([^/]+)/(catalog|collection)\.json", href)
    if not match or not (SLUG.fullmatch(match[1]) or VERSION.fullmatch(match[1])):
        return None
    return match[1] if identity == ROOT_ID else f"{identity}/{match[1]}"


def without_text(document):
    value = copy.deepcopy(document)
    value.pop("title", None)
    value.pop("description", None)
    for link in value.get("links", []):
        if link.get("rel") == "child":
            link.pop("title", None)
    return value


def retitle(document, identity):
    value = copy.deepcopy(document)
    value.update(text(identity))
    for link in value.get("links", []):
        if link.get("rel") != "child":
            continue
        child = child_identity(identity, link["href"])
        if child is None:
            continue
        if child.count("/") == 3:
            link["title"] = child.rsplit("/", 1)[1]
        elif has_text(child):
            link["title"] = text(child)["title"]
    if without_text(value) != without_text(document) or value.get("assets") != document.get(
        "assets"
    ):
        raise AssertionError(f"Rewrite would change more than text: {identity}")
    return value


class Plan:
    def __init__(self):
        self.changes = []
        self.unchanged = []
        self.pinned = []
        self.skipped = []

    def summary(self):
        return {
            "update": [change["key"] for change in self.changes],
            "unchanged": len(self.unchanged),
            "pinned": [
                {"key": item["key"], "manifests": item["manifests"]} for item in self.pinned
            ],
            "skipped": self.skipped,
        }


def build_plan(store, pins, include_versions=False):
    plan = Plan()

    def propose(key, before, token, after, pinned_by=()):
        if PurePosixPath(key).name not in DOCUMENTS:
            raise AssertionError(f"Not a metadata document: {key}")
        entry = {"key": key, "before": before, "after": after, "token": token}
        if after == before:
            plan.unchanged.append(key)
        elif pinned_by:
            plan.pinned.append({**entry, "manifests": sorted(set(pinned_by))})
        else:
            plan.changes.append(entry)

    def node(folder, name, identity, pinned_by=()):
        key = f"{folder}/{name}" if folder else name
        loaded = store.read(key)
        if loaded is None:
            plan.skipped.append(f"{key}: missing")
            return None
        data, token = loaded
        document = json.loads(data)
        if document.get("id") != identity:
            raise ValueError(f"Unexpected catalog identity in {key}: {document.get('id')}")
        if encode(document) != data:
            plan.skipped.append(f"{key}: not in canonical compact JSON form")
            return document
        if not has_text(identity):
            plan.skipped.append(f"{key}: no catalog text for {identity}")
            return document
        propose(key, data, token, encode(retitle(document, identity)), pinned_by)
        meta = text(identity)
        for guide in GUIDES:
            guide_key = f"{folder}/{guide}" if folder else guide
            existing = store.read(guide_key)
            if existing is not None:
                body = readme(meta["title"], meta["description"], name).encode()
                propose(
                    guide_key, existing[0], existing[1], body, pins.get(guide_key, ()) or pinned_by
                )
        return document

    def children(document, identity):
        for link in (document or {}).get("links", []):
            if link.get("rel") == "child":
                child = child_identity(identity, link["href"])
                if child is not None:
                    yield child

    root = store.read("catalog.json")
    if root is not None and json.loads(root[0]).get("id") == ROOT_ID:
        node("", "catalog.json", ROOT_ID)
    else:
        plan.skipped.append("catalog.json: not this collection's results root")
    collection = node(COLLECTION, "catalog.json", COLLECTION)
    if collection is None:
        raise ValueError("Expected future-risk-index/catalog.json at the results root")
    for dataset in children(collection, COLLECTION):
        dataset_doc = node(dataset, "catalog.json", dataset)
        for file in children(dataset_doc, dataset):
            file_doc = node(file, "catalog.json", file)
            for version in children(file_doc, file):
                if not version.rsplit("/", 1)[1].startswith("v") or version.count("/") != 3:
                    continue
                if not include_versions:
                    plan.skipped.append(f"{version}: version documents not requested")
                    continue
                pinned_by = pins.get(f"{version}/collection.json", ())
                node(version, "collection.json", version, pinned_by)
    return plan


def diff(change):
    key = change["key"]

    def lines(data):
        if key.endswith(".json"):
            data = json.dumps(json.loads(data), indent=2, ensure_ascii=False).encode()
        return data.decode().splitlines(keepends=True)

    return "".join(
        difflib.unified_diff(
            lines(change["before"]), lines(change["after"]), f"a/{key}", f"b/{key}", n=1
        )
    )


def rewrite(
    store,
    *,
    dry_run=True,
    include_versions=False,
    pin_manifests=None,
    show_pinned=False,
    out=sys.stdout,
):
    pins = load_pins(store, default_pin_manifests() if pin_manifests is None else pin_manifests)
    plan = build_plan(store, pins, include_versions)
    for change in plan.changes:
        out.write(diff(change))
    for item in plan.pinned:
        out.write(f"# skip {item['key']}: hash recorded by {', '.join(item['manifests'])}\n")
        if show_pinned:
            out.write(diff(item))
    if not dry_run:
        for change in sorted(plan.changes, key=lambda c: -len(PurePosixPath(c["key"]).parts)):
            store.write(change["key"], change["after"], change["token"])
    return {"dryRun": dry_run, **plan.summary()}


def main(argv=None):
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    target = parser.add_mutually_exclusive_group(required=True)
    target.add_argument("--results-uri", help="gs://bucket[/prefix] holding catalog.json")
    target.add_argument("--root", type=Path, help="Local copy of the results bucket")
    parser.add_argument("--dry-run", action="store_true", help="Print a diff; write nothing")
    parser.add_argument(
        "--include-unpinned-versions",
        action="store_true",
        help="Also rewrite version collection.json/README.md/AGENTS.md no manifest records",
    )
    parser.add_argument(
        "--pin-manifest",
        action="append",
        type=Path,
        help="Extra manifest whose files are pinned (default: releases/reviews/*/*.json)",
    )
    parser.add_argument("--show-pinned", action="store_true", help="Also diff pinned documents")
    args = parser.parse_args(argv)
    store = GcsStore(args.results_uri) if args.results_uri else LocalStore(args.root)
    pins = args.pin_manifest
    if pins is not None:
        pins = [*default_pin_manifests(), *pins]
    summary = rewrite(
        store,
        dry_run=args.dry_run,
        include_versions=args.include_unpinned_versions,
        pin_manifests=pins,
        show_pinned=args.show_pinned,
    )
    print(json.dumps(summary, indent=2))


if __name__ == "__main__":
    main()
