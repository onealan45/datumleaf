#!/usr/bin/env python3
"""Sort pinned OCJS build inputs and retain the exact linker input evidence."""
import argparse
import hashlib
import json
import os
import shutil
import sys
from pathlib import Path

ORIGINAL_SHA256 = {
    "buildFromYaml.py": "79b280afc1e56883a7b351e0d5e6a690ecff0e2f7b3493eab0664e5bd42be697",
    "Common.py": "4510c182d34ef8c3ab8f9752ae9cb395e9f0e98b1a7d7f100d0beea1a9a5ec84",
}
PATCHED_SHA256 = {
    "buildFromYaml.py": "181ad4d2e17c7cbe035571cfb20557637c8d5212652fd37028d19a434226b8c4",
    "Common.py": "3d582fbb5c4949da262a2ce80be1d73a7f4cc778870a805c43cf37cf2f9b0012",
}
FIXED_ENVIRONMENT = {
    "PYTHONHASHSEED": "0", "SOURCE_DATE_EPOCH": "0", "LC_ALL": "C", "TZ": "UTC",
    "EMCC_CORES": "1", "BINARYEN_CORES": "1", "PYTHONDONTWRITEBYTECODE": "1",
}
OUTPUT_FILES = ["replicad_iges_candidate.js", "replicad_iges_candidate.wasm",
                "replicad_iges_candidate.d.ts", "replicad_iges_candidate.js.link-inputs.json",
                "determinism-inputs.json", "occt-source-inputs.tar.gz",
                "analyzer-lifetime-patch.json", "analyzer-rebuild.json",
                "shape-lifetime-patch.json", "shape-rebuild.json"]


def identity(path):
    digest = hashlib.sha256()
    size = 0
    with Path(path).open("rb") as source:
        for block in iter(lambda: source.read(1024 * 1024), b""):
            digest.update(block)
            size += len(block)
    return {"bytes": size, "sha256": digest.hexdigest()}


def save(path, value):
    Path(path).write_text(json.dumps(value, indent=2, sort_keys=True) + "\n", encoding="utf-8")


def sorted_walk(path):
    """Sort both recursion and filenames; sorting only the yielded tuple is insufficient."""
    for directory, directories, filenames in os.walk(path):
        directories.sort()
        yield directory, directories, sorted(filenames)


def patch_source(name, data):
    if hashlib.sha256(data).hexdigest() != ORIGINAL_SHA256[name]:
        raise ValueError("Unexpected pinned builder source: " + name)
    text = data.decode("utf-8")
    count = 4 if name == "buildFromYaml.py" else 2
    if text.count("os.walk(") != count:
        raise ValueError("Unexpected filesystem traversal count: " + name)
    text = text.replace("os.walk(", "sorted_walk(")
    imports = "from datumleaf_deterministic import sorted_walk"
    if name == "buildFromYaml.py":
        imports += ", record_link_inputs"
        anchor = '  subprocess.check_call([\n    "emcc", "-lembind",'
        if text.count(anchor) != 1:
            raise ValueError("Expected exactly one emcc link invocation")
        text = text.replace(anchor,
            "  bindingsO.sort()\n  sourcesO.sort()\n"
            "  record_link_inputs(build, additionalBindCodeO, bindingsO, sourcesO, ocIncludePaths + additionalIncludePaths)\n" + anchor)
    result = text.replace("import os\n", "import os\n" + imports + "\n", 1).encode("utf-8")
    if hashlib.sha256(result).hexdigest() != PATCHED_SHA256[name]:
        raise ValueError("Builder patch differs from its reviewed output: " + name)
    return result


def apply(source_root, out):
    source_root, out = Path(source_root), Path(out)
    if (out / "determinism-inputs.json").exists():
        raise ValueError("Refusing to reuse a patched build directory")
    actual_environment = {key: os.environ.get(key) for key in FIXED_ENVIRONMENT}
    if actual_environment != FIXED_ENVIRONMENT:
        raise ValueError("Build environment does not match the fixed recipe")
    # Validate every input before mutating the fresh container's builder.
    originals = {name: (source_root / name).read_bytes() for name in ORIGINAL_SHA256}
    patched = {name: patch_source(name, data) for name, data in originals.items()}
    original_dir, patched_dir = out / "builder-original", out / "builder-patched"
    original_dir.mkdir(parents=True, exist_ok=False)
    patched_dir.mkdir(parents=True, exist_ok=False)
    changes = {}
    for name, data in patched.items():
        (original_dir / name).write_bytes(originals[name])
        (source_root / name).write_bytes(data)
        (patched_dir / name).write_bytes(data)
        changes[name] = {"original": identity(original_dir / name), "patched": identity(patched_dir / name)}
    helper = source_root / "datumleaf_deterministic.py"
    shutil.copyfile(Path(__file__), helper)
    shutil.copyfile(helper, patched_dir / helper.name)
    save(out / "determinism-inputs.json", {
        "schema": "datumleaf.occt-deterministic-inputs/v1", "environment": actual_environment,
        "patcher": identity(__file__), "helper": identity(helper), "sources": changes,
        "policy": "sorted-recursion-filenames-includes-link-objects-and-typescript",
        "sourceDateEpochMeaning": "Fixed reproducibility timestamp; not the historical source or build date.",
    })


def record_link_inputs(build, additional, bindings, sources, includes):
    if bindings != sorted(bindings) or sources != sorted(sources):
        raise ValueError("Link object paths must be sorted")
    objects = ([additional] if additional else []) + bindings + sources
    if len(objects) != len(set(objects)):
        raise ValueError("Duplicate link object")
    manifest = {
        "schema": "datumleaf.occt-link-inputs/v1",
        "environment": {key: os.environ.get(key) for key in FIXED_ENVIRONMENT},
        "recipe": identity(Path.cwd() / "determinism-inputs.json"),
        "config": identity(Path(sys.argv[1])), "includePaths": includes,
        "command": ["emcc", "-lembind", additional or "", *bindings, *sources,
                    "-o", str(Path.cwd() / build["name"]),
                    "-pthread" if os.environ["threading"] == "multi-threaded" else "", *build["emccFlags"]],
        "objects": [{"path": path, **identity(path)} for path in objects],
    }
    if manifest["environment"] != FIXED_ENVIRONMENT:
        raise ValueError("Link environment changed after applying the recipe")
    analyzer_report = Path.cwd() / "analyzer-rebuild.json"
    if analyzer_report.exists():
        analyzer = json.loads(analyzer_report.read_text(encoding="utf-8"))
        rebuilt = analyzer.get("rebuiltObject", {})
        if analyzer.get("ok") is not True or analyzer.get("bindingRecompiled") is not True:
            raise ValueError("Analyzer source patch has not been recompiled")
        matches = [entry for entry in manifest["objects"] if entry["path"] == rebuilt.get("path")]
        if len(matches) != 1 or matches[0] != rebuilt:
            raise ValueError("The link does not use the exact rebuilt Analyzer binding object")
        manifest["rebuiltOwnedAnalyzer"] = {"report": identity(analyzer_report), "object": rebuilt}
    shape_inputs_path = Path.cwd() / "shape-lifetime-inputs.json"
    if shape_inputs_path.exists():
        expected = json.loads(shape_inputs_path.read_text(encoding="utf-8"))["classes"]
        shape_report_path = Path.cwd() / "shape-rebuild.json"
        shape_report = json.loads(shape_report_path.read_text(encoding="utf-8"))
        records = shape_report.get("objects", [])
        if (shape_report.get("ok") is not True or shape_report.get("bindingsRecompiled") is not True
                or shape_report.get("classes") != sorted(expected)
                or sorted(record.get("class", "") for record in records) != sorted(expected)
                or {key: shape_report.get("inputs", {}).get(key) for key in ["sha256", "bytes"]} != identity(shape_inputs_path)):
            raise ValueError("Owned shape source changes lack complete current recompilation evidence")
        for record in records:
            rebuilt, entry = record.get("rebuiltObject", {}), expected[record["class"]]
            if (rebuilt.get("path") != entry["path"] + ".o"
                    or rebuilt.get("sha256") == entry["objectOriginal"]
                    or record.get("source", {}).get("sha256") != entry["sourcePatched"]):
                raise ValueError("Owned shape evidence names an old or different source/object")
            matches = [item for item in manifest["objects"] if item["path"] == rebuilt.get("path")]
            if len(matches) != 1 or matches[0] != rebuilt:
                raise ValueError("The link does not use the exact rebuilt owned shape object: " + record["class"])
        manifest["rebuiltOwnedShapes"] = {"report": identity(shape_report_path), "objects": records}
    save(Path.cwd() / (build["name"] + ".link-inputs.json"), manifest)


def compare(first, second, report_path):
    first, second = Path(first), Path(second)
    report = {"schema": "datumleaf.occt-reproducibility/v1", "ok": False,
              "mode": "two-fresh-containers-same-pinned-image", "files": {}, "errors": []}
    for name in OUTPUT_FILES:
        try:
            left, right = identity(first / name), identity(second / name)
            equal = left == right
            report["files"][name] = {"first": left, "second": right, "byteIdentical": equal}
            if not equal:
                report["errors"].append("Rebuilt bytes differ: " + name)
        except OSError as error:
            report["errors"].append(str(error))
    report["ok"] = not report["errors"] and len(report["files"]) == len(OUTPUT_FILES)
    save(report_path, report)
    return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    prepare = commands.add_parser("apply")
    prepare.add_argument("--source-root", type=Path, default=Path("/opencascade.js/src"))
    prepare.add_argument("--out", type=Path, default=Path("/src"))
    comparison = commands.add_parser("compare")
    comparison.add_argument("first", type=Path)
    comparison.add_argument("second", type=Path)
    comparison.add_argument("--report", type=Path, required=True)
    args = parser.parse_args()
    if args.command == "apply":
        apply(args.source_root, args.out)
    else:
        result = compare(args.first, args.second, args.report)
        print(json.dumps(result))
        sys.exit(0 if result["ok"] else 1)
