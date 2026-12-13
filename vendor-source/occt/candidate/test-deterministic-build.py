#!/usr/bin/env python3
"""Exercise the actual pinned builder with reversed filesystem enumeration."""
import importlib.util
import json
import os
import subprocess
import sys
import tempfile
import types
import unittest
import warnings
from contextlib import contextmanager
from pathlib import Path
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
SOURCE = Path(sys.argv.pop(1)) if len(sys.argv) > 1 and not sys.argv[1].startswith("-") else HERE / "builder-original"
spec = importlib.util.spec_from_file_location("datumleaf_deterministic", HERE / "deterministic-build.py")
recipe = importlib.util.module_from_spec(spec)
spec.loader.exec_module(recipe)
ORIGINAL_WALK = os.walk


@contextmanager
def working_directory(path):
    previous = Path.cwd()
    os.chdir(path)
    try:
        yield
    finally:
        os.chdir(previous)


def traversal(reverse):
    def walk(path, topdown=True, onerror=None, followlinks=False):
        for directory, directories, filenames in ORIGINAL_WALK(path, topdown, onerror, followlinks):
            directories.sort(reverse=reverse)
            yield directory, directories, sorted(filenames, reverse=reverse)
    return walk


class DeterministicBuildTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.root = Path(self.temporary.name)
        self.addCleanup(self.temporary.cleanup)

    def builder(self, patched, reverse):
        library = self.root / "library"
        for group, symbol in [("Zed", "Zed"), ("Alpha", "Alpha")]:
            directory = library / "bindings" / group
            directory.mkdir(parents=True, exist_ok=True)
            (directory / (symbol + ".cpp.o")).write_bytes(symbol.encode())
            (directory / (symbol + ".d.ts.json")).write_text(json.dumps({
                ".d.ts": "export declare class " + symbol + " {}\n", "exports": [symbol], "kind": "class"}))
        directory = library / "sources"
        directory.mkdir(parents=True, exist_ok=True)
        for name in ["Zed.o", "Alpha.o", "XBRepMesh.o"]:
            (directory / name).write_text(name)
        config = {"mainBuild": {"name": "test.js", "bindings": [{"symbol": "Zed"}, {"symbol": "Alpha"}],
                                "emccFlags": ["-O3"]}, "extraBuilds": [], "additionalCppCode": "",
                  "generateTypescriptDefinitions": True}
        config_path, schema_path = self.root / "input.yml", self.root / "schema.py"
        config_path.write_text(json.dumps(config))
        schema_path.write_text("{}")
        (self.root / "determinism-inputs.json").write_text("{}\n")
        original = (SOURCE / "buildFromYaml.py").read_bytes()
        text = (recipe.patch_source("buildFromYaml.py", original) if patched else original).decode()
        # Relocate only filesystem roots for the test; execute the complete pinned builder.
        text = text.replace('libraryBasePath = "/opencascade.js/build"', "libraryBasePath = " + repr(str(library)))
        text = text.replace('"/opencascade.js/src/customBuildSchema.py"', repr(str(schema_path)))
        class Validator:
            def __init__(self, schema): pass
            def validate(self, config, schema): return True
            def normalized(self, config): return config
        modules = {
            "datumleaf_deterministic": recipe,
            "generateBindings": types.SimpleNamespace(generateCustomCodeBindings=lambda _: None),
            "compileBindings": types.SimpleNamespace(compileCustomCodeBindings=lambda _: None),
            "Common": types.SimpleNamespace(ocIncludePaths=[], additionalIncludePaths=[]),
            "cerberus": types.SimpleNamespace(Validator=Validator),
            "yaml": types.SimpleNamespace(safe_load=lambda stream: json.load(stream)),
        }
        commands = []
        with working_directory(self.root), patch.dict(sys.modules, modules), \
             patch.object(sys, "argv", ["buildFromYaml.py", str(config_path)]), \
             patch.dict(os.environ, {**recipe.FIXED_ENVIRONMENT, "threading": "single-threaded"}), \
             patch.object(os, "walk", traversal(reverse)), \
             patch.object(subprocess, "check_call", lambda command: commands.append(command)), \
             warnings.catch_warnings():
            warnings.simplefilter("ignore", ResourceWarning)
            namespace = {"__name__": "__main__"}
            exec(compile(text, "buildFromYaml.py", "exec"), namespace)
            # Upstream leaves this stream open until interpreter exit; emulate that flush.
            namespace["typescriptDefinitionsFile"].close()
            namespace["f"].close()
        manifest = self.root / "test.js.link-inputs.json"
        return commands, (self.root / "test.d.ts").read_bytes(), manifest.read_bytes() if patched else None

    def test_observed_upstream_link_and_declaration_order_depend_on_directory_enumeration(self):
        normal, reversed_order = self.builder(False, False), self.builder(False, True)
        self.assertNotEqual(normal[0], reversed_order[0])
        self.assertNotEqual(normal[1], reversed_order[1])

    def test_patched_real_builder_has_identical_link_command_declarations_and_input_hashes(self):
        normal, reversed_order = self.builder(True, False), self.builder(True, True)
        self.assertEqual(normal, reversed_order)
        manifest = json.loads(normal[2])
        self.assertEqual(len(manifest["objects"]), 4)
        self.assertTrue(all(entry["sha256"] and entry["bytes"] for entry in manifest["objects"]))
        self.assertNotIn("XBRepMesh.o", " ".join(normal[0][0]))

    def test_source_hash_guard_refuses_modified_or_already_patched_upstream(self):
        for name in recipe.ORIGINAL_SHA256:
            original = (SOURCE / name).read_bytes()
            with self.assertRaises(ValueError): recipe.patch_source(name, original + b"\n")
            with self.assertRaises(ValueError): recipe.patch_source(name, recipe.patch_source(name, original))

    def test_link_refuses_stale_or_uncompiled_analyzer_object_evidence(self):
        _, _, manifest_bytes = self.builder(True, False)
        actual = json.loads(manifest_bytes)["objects"][0]
        report = {"ok": True, "bindingRecompiled": True, "rebuiltObject": actual}
        target = self.root / "analyzer-rebuild.json"
        target.write_text(json.dumps(report))
        linked = json.loads(self.builder(True, False)[2])
        self.assertEqual(linked["rebuiltOwnedAnalyzer"]["object"], actual)
        report["rebuiltObject"] = {**actual, "sha256": "0" * 64}
        target.write_text(json.dumps(report))
        with self.assertRaises(ValueError): self.builder(True, False)
        report["rebuiltObject"], report["bindingRecompiled"] = actual, False
        target.write_text(json.dumps(report))
        with self.assertRaises(ValueError): self.builder(True, False)

    def test_link_requires_every_current_owned_shape_object_and_complete_evidence(self):
        _, _, manifest_bytes = self.builder(True, False)
        actual = json.loads(manifest_bytes)["objects"][:2]
        expected = {name: {"path": item["path"][:-2], "objectOriginal": "0" * 64,
                           "sourcePatched": "a" * 64} for name, item in zip(["Alpha", "Zed"], actual)}
        inputs = self.root / "shape-lifetime-inputs.json"
        inputs.write_text(json.dumps({"classes": expected}), encoding="utf-8")
        report = {"ok": True, "bindingsRecompiled": True, "classes": sorted(expected),
                  "inputs": recipe.identity(inputs), "objects": [
                      {"class": name, "source": {"sha256": "a" * 64}, "rebuiltObject": item}
                      for name, item in zip(sorted(expected), actual)]}
        target = self.root / "shape-rebuild.json"
        with self.assertRaises(FileNotFoundError): self.builder(True, False)
        target.write_text(json.dumps(report), encoding="utf-8")
        linked = json.loads(self.builder(True, False)[2])
        self.assertEqual(linked["rebuiltOwnedShapes"]["objects"], report["objects"])
        for mutate in [
            lambda r: r["objects"][0]["rebuiltObject"].update(sha256="f" * 64),
            lambda r: r["objects"].pop(),
            lambda r: r.update(bindingsRecompiled=False),
            lambda r: r["inputs"].update(sha256="f" * 64),
            lambda r: r["objects"][0]["source"].update(sha256="f" * 64),
        ]:
            modified = json.loads(json.dumps(report)); mutate(modified)
            target.write_text(json.dumps(modified), encoding="utf-8")
            with self.assertRaises(ValueError): self.builder(True, False)
    def test_apply_validates_all_sources_and_environment_before_mutating(self):
        source_root, out = self.root / "source", self.root / "out"
        source_root.mkdir(); out.mkdir()
        originals = {name: (SOURCE / name).read_bytes() for name in recipe.ORIGINAL_SHA256}
        for name, data in originals.items(): (source_root / name).write_bytes(data)
        with patch.dict(os.environ, {**recipe.FIXED_ENVIRONMENT, "PYTHONHASHSEED": "17"}):
            with self.assertRaises(ValueError): recipe.apply(source_root, out)
        (source_root / "Common.py").write_bytes(originals["Common.py"] + b"\n")
        with patch.dict(os.environ, recipe.FIXED_ENVIRONMENT):
            with self.assertRaises(ValueError): recipe.apply(source_root, out)
        self.assertEqual((source_root / "buildFromYaml.py").read_bytes(), originals["buildFromYaml.py"])
        self.assertEqual(list(out.iterdir()), [])

    def test_common_include_paths_are_stable_under_reversed_enumeration(self):
        source = recipe.patch_source("Common.py", (SOURCE / "Common.py").read_bytes()).decode()
        include_root, clang_root = self.root / "includes", self.root / "clang"
        for name in ["Zed", "Alpha"]:
            directory = include_root / name
            directory.mkdir(parents=True)
            for header in ["z.hxx", "a.hxx"]: (directory / header).write_text("")
        (clang_root / "14.0").mkdir(parents=True)
        source = source.replace('"/occt/src/"', repr(str(include_root)))
        source = source.replace("'/emsdk/upstream/lib/clang/'", repr(str(clang_root)))
        results = []
        for reverse in [False, True]:
            namespace = {}
            with patch.dict(sys.modules, {
                "datumleaf_deterministic": recipe,
                "filter.filterIncludeFiles": types.SimpleNamespace(filterIncludeFile=lambda name: name.endswith(".hxx")),
            }), patch.object(os, "walk", traversal(reverse)):
                exec(compile(source, "Common.py", "exec"), namespace)
            results.append((namespace["ocIncludeFiles"], namespace["ocIncludePaths"], namespace["includePathArgs"]))
        self.assertEqual(*results)

    def test_byte_comparison_refuses_missing_files_and_changed_wasm(self):
        first, second = self.root / "first", self.root / "second"
        first.mkdir(); second.mkdir()
        target = self.root / "comparison.json"
        self.assertFalse(recipe.compare(first, second, target)["ok"])
        for name in recipe.OUTPUT_FILES:
            (first / name).write_bytes(name.encode())
            (second / name).write_bytes(name.encode())
        self.assertTrue(recipe.compare(first, second, target)["ok"])
        (second / "replicad_iges_candidate.wasm").write_bytes(b"changed core")
        result = recipe.compare(first, second, target)
        self.assertFalse(result["ok"])
        self.assertFalse(result["files"]["replicad_iges_candidate.wasm"]["byteIdentical"])


if __name__ == "__main__":
    unittest.main()
