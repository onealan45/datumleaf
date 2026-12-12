#!/usr/bin/env python3
"""Restore destruction for the owned BRepCheck_Analyzer binding only."""
import argparse
import hashlib
import json
from pathlib import Path

GENERATOR_ORIGINAL_SHA256 = "2a9ccca339e74416d4605f0289bb0603502d1ce189eb370b66423765e81d5aac"
GENERATOR_PATCHED_SHA256 = "1411dba87d8502858ab2255d8b1fb055986b62e103d0df4db9b216fbbcaeb13b"
BINDING_ORIGINAL_SHA256 = "895d660d0e7784fe1d5156bf1b63afcf455c70c26ac2b130d109601df2223aae"
BINDING_PATCHED_SHA256 = "e32bc0106b87c88f3662e5417322cec43556d6d3fd443994da99e133c020b13a"
GENERATOR_BEFORE = "    if nonPublicDestructor or placementDelete:\n"
GENERATOR_AFTER = ('    if nonPublicDestructor or (placementDelete and '
                   'theClass.spelling != "BRepCheck_Analyzer"):\n')
BINDING_BEFORE = ("namespace emscripten { namespace internal { template<> void "
                  "raw_destructor<BRepCheck_Analyzer>(BRepCheck_Analyzer* ptr) "
                  "{ /* do nothing */ } } }\n")
BINDING_AFTER = BINDING_BEFORE.replace("/* do nothing */", "delete ptr;")


def sha256(data):
    return hashlib.sha256(data).hexdigest()


def prepare(data, original_hash, before, after, label):
    text = data.decode("utf-8")
    if sha256(data) == original_hash:
        if text.count(before) != 1 or after in text:
            raise ValueError("Unexpected pinned source structure: " + label)
        patched = text.replace(before, after, 1).encode("utf-8")
        return patched, "applied"
    if text.count(after) == 1 and before not in text:
        original = text.replace(after, before, 1).encode("utf-8")
        if sha256(original) == original_hash:
            return data, "already-applied"
    raise ValueError("Unknown source rejected before mutation: " + label)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--generator", required=True, type=Path)
    parser.add_argument("--binding", required=True, type=Path)
    parser.add_argument("--expected-binding-sha256", default=BINDING_ORIGINAL_SHA256)
    parser.add_argument("--report", required=True, type=Path)
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    if args.expected_binding_sha256 != BINDING_ORIGINAL_SHA256:
        raise ValueError("Binding identity differs from the reviewed pinned image input")
    if args.generator.resolve() == args.binding.resolve():
        raise ValueError("Generator and generated binding must be distinct files")
    sources = [
        ("generator", args.generator, GENERATOR_ORIGINAL_SHA256, GENERATOR_PATCHED_SHA256, GENERATOR_BEFORE, GENERATOR_AFTER),
        ("binding", args.binding, BINDING_ORIGINAL_SHA256, BINDING_PATCHED_SHA256, BINDING_BEFORE, BINDING_AFTER),
    ]
    changes = []
    for label, path, expected, expected_patched, before, after in sources:
        original = path.read_bytes()
        patched, status = prepare(original, expected, before, after, label)
        if sha256(patched) != expected_patched:
            raise ValueError("Patched output differs from the reviewed change: " + label)
        changes.append((path, original, patched, {"role": label, "path": str(path), "originalSha256": expected,
            "inputSha256": sha256(original), "patchedSha256": sha256(patched), "status": status}))
    # Validate both sources before writing either one. Private destructors and
    # all other placement-delete classes retain the pinned generator behavior.
    if not args.check:
        for path, original, patched, _ in changes:
            if original != patched:
                path.write_bytes(patched)
    report = {"schema": "datumleaf.analyzer-binding-patch/v1", "ok": True,
        "checkOnly": args.check, "class": "BRepCheck_Analyzer", "patcherSha256": sha256(Path(__file__).read_bytes()),
        "sources": [record for _, _, _, record in changes],
        "bindingRecompiled": False,
        "requiredNextStep": "Remove the old BRepCheck_Analyzer binding object, rebuild it with the pinned compiler, and record its new hash in linker input evidence."}
    args.report.parent.mkdir(parents=True, exist_ok=True)
    args.report.write_text(json.dumps(report, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    print(json.dumps(report, sort_keys=True))


if __name__ == "__main__":
    main()
