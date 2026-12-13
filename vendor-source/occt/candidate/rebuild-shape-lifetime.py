#!/usr/bin/env python3
"""Recompile only the reviewed native value and builder owners with pinned flags."""
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import shutil
import sys

SOURCE = Path("/opencascade.js/src")
BINDINGS = Path("/opencascade.js/build/bindings")
OUT = Path("/src")


def identity(path):
    data = path.read_bytes()
    return {"path": str(path), "bytes": len(data), "sha256": hashlib.sha256(data).hexdigest()}


def main():
    if os.environ.get("threading") != "single-threaded":
        raise ValueError("Owned shape rebuild requires the pinned single-threaded image")
    spec = importlib.util.spec_from_file_location("shape_lifetime", OUT / "shape-lifetime.py")
    patcher = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(patcher)
    inputs, _ = patcher.prepare_changes(SOURCE / "bindings.py", BINDINGS)
    compiler = identity(SOURCE / "compileBindings.py")
    if compiler["sha256"] != inputs["compilerDriverSha256"]:
        raise ValueError("The pinned binding compiler changed")
    old_objects = {}
    for name, entry in sorted(inputs["classes"].items()):
        original = identity(Path(entry["path"] + ".o"))
        if original["sha256"] != entry["objectOriginal"]:
            raise ValueError("Unexpected original object; refuse reused container: " + name)
        old_objects[name] = original
    original_dir, patched_dir = OUT / "shape-original", OUT / "shape-patched"
    if original_dir.exists() or patched_dir.exists():
        raise ValueError("Owned shape rebuild requires fresh output directories")
    original_dir.mkdir(); patched_dir.mkdir()
    shutil.copyfile(SOURCE / "bindings.py", original_dir / "bindings.py")
    for entry in inputs["classes"].values():
        for path in [Path(entry["path"]), Path(entry["path"] + ".o")]:
            shutil.copyfile(path, original_dir / path.name)
    patcher.apply(SOURCE / "bindings.py", BINDINGS, OUT / "shape-lifetime-patch.json")
    shutil.copyfile(SOURCE / "bindings.py", patched_dir / "bindings.py")
    sys.path.insert(0, str(SOURCE))
    from compileBindings import buildOneFile
    records = []
    for name, entry in sorted(inputs["classes"].items()):
        binding, object_path = Path(entry["path"]), Path(entry["path"] + ".o")
        # Regenerating source alone leaves the old cached no-op destructor linked.
        object_path.unlink()
        buildOneFile({"threading": "single-threaded"}, str(binding))
        rebuilt = identity(object_path)
        if rebuilt["bytes"] == 0 or rebuilt["sha256"] == entry["objectOriginal"]:
            raise ValueError("Required object recompilation did not change " + name)
        for path in [binding, object_path]:
            shutil.copyfile(path, patched_dir / path.name)
        records.append({"class": name, "source": identity(binding),
                        "originalObject": old_objects[name], "rebuiltObject": rebuilt})
    report = {"schema": "datumleaf.owned-shape-rebuild/v1", "ok": True,
        "bindingsRecompiled": True, "classes": sorted(inputs["classes"]), "objects": records,
        "inputs": identity(OUT / "shape-lifetime-inputs.json"),
        "patcher": identity(OUT / "shape-lifetime.py"), "rebuildScript": identity(Path(__file__)),
        "compilerDriver": compiler, "generator": identity(SOURCE / "bindings.py"),
        "linkEvidenceRequired": "Every listed rebuiltObject must occur exactly once with its exact path, size and hash in the actual link."}
    (OUT / "shape-rebuild.json").write_text(json.dumps(report, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    print(json.dumps(report, sort_keys=True))


if __name__ == "__main__":
    main()
