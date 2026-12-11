#!/usr/bin/env python3
"""Restore only reviewed public value/handle-owner destructors in the pinned image."""
import argparse
import hashlib
import json
from pathlib import Path

HERE = Path(__file__).resolve().parent
INPUTS_SHA256 = "bac57bc40c1c44959be362bbdd1106e60e2ece283350cc51ea410fbb16008a56"
GENERATOR_BEFORE = ('    if nonPublicDestructor or (placementDelete and '
                    'theClass.spelling != "BRepCheck_Analyzer"):\n')


def sha256(data):
    return hashlib.sha256(data).hexdigest()


def load_inputs():
    path = HERE / "shape-lifetime-inputs.json"
    data = path.read_bytes()
    if sha256(data) != INPUTS_SHA256:
        raise ValueError("Owned shape input identities differ from the reviewed recipe")
    return json.loads(data)


def prepare(data, original_hash, patched_hash, before, after, label):
    text = data.decode("utf-8")
    if sha256(data) == original_hash:
        if text.count(before) != 1 or after in text:
            raise ValueError("Unexpected pinned source structure: " + label)
        result, status = text.replace(before, after, 1).encode("utf-8"), "applied"
    elif sha256(data) == patched_hash and text.count(after) == 1 and before not in text:
        result, status = data, "already-applied"
    else:
        raise ValueError("Unknown source rejected before mutation: " + label)
    if sha256(result) != patched_hash:
        raise ValueError("Patched source differs from the reviewed output: " + label)
    return result, status


def prepare_changes(generator, binding_root):
    inputs = load_inputs()
    sources = [("generator", generator, inputs["generatorOriginalSha256"],
                inputs["generatorPatchedSha256"], GENERATOR_BEFORE, inputs["generatorAfter"])]
    for name, entry in sorted(inputs["classes"].items()):
        path = binding_root / name.split("_")[0] / (name + ".hxx") / (name + ".cpp")
        before = ("namespace emscripten { namespace internal { template<> void "
                  "raw_destructor<" + name + ">(" + name + "* ptr) { /* do nothing */ } } }\n")
        sources.append((name, path, entry["sourceOriginal"], entry["sourcePatched"],
                        before, before.replace("/* do nothing */", "delete ptr;")))
    paths = [path.resolve() for _, path, *_ in sources]
    if len(paths) != len(set(paths)):
        raise ValueError("Every generator and binding source must be a distinct file")
    changes = []
    for role, path, original_hash, patched_hash, before, after in sources:
        original = path.read_bytes()
        patched, status = prepare(original, original_hash, patched_hash, before, after, role)
        changes.append((path, original, patched, {"role": role, "path": str(path),
            "originalSha256": original_hash, "inputSha256": sha256(original),
            "patchedSha256": sha256(patched), "status": status}))
    return inputs, changes


def apply(generator, binding_root, report_path, check=False):
    inputs, changes = prepare_changes(generator, binding_root)
    # Validate every input before writing any one of them. Private
    # destructors and every unlisted placement-delete class keep their policy.
    if not check:
        for path, original, patched, _ in changes:
            if original != patched:
                path.write_bytes(patched)
    report = {"schema": "datumleaf.owned-shape-binding-patch/v1", "ok": True,
        "checkOnly": check, "classes": sorted(inputs["classes"]),
        "patcherSha256": sha256(Path(__file__).read_bytes()), "inputsSha256": INPUTS_SHA256,
        "sources": [record for _, _, _, record in changes], "bindingsRecompiled": False,
        "requiredNextStep": "Recompile each listed object with the pinned compiler and verify every rebuilt hash in the actual linker inputs."}
    report_path.parent.mkdir(parents=True, exist_ok=True)
    report_path.write_text(json.dumps(report, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--generator", required=True, type=Path)
    parser.add_argument("--binding-root", required=True, type=Path)
    parser.add_argument("--report", required=True, type=Path)
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    print(json.dumps(apply(args.generator, args.binding_root, args.report, args.check), sort_keys=True))
