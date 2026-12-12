#!/usr/bin/env python3
"""Check the reviewed native owner patch against actual pinned source bytes."""
import importlib.util
import json
from pathlib import Path
import sys
import tempfile
import unittest

HERE = Path(__file__).resolve().parent
ORIGINAL = Path(sys.argv.pop(1)) if len(sys.argv) > 1 and not sys.argv[1].startswith("-") else HERE / "shape-original"
spec = importlib.util.spec_from_file_location("shape_lifetime", HERE / "shape-lifetime.py")
recipe = importlib.util.module_from_spec(spec)
spec.loader.exec_module(recipe)


class OwnedShapePatchTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        self.generator, self.bindings = self.root / "bindings.py", self.root / "bindings"
        self.generator.write_bytes((ORIGINAL / "bindings.py").read_bytes())
        self.inputs = recipe.load_inputs()
        self.paths = [self.generator]
        for name in self.inputs["classes"]:
            path = self.bindings / name.split("_")[0] / (name + ".hxx") / (name + ".cpp")
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes((ORIGINAL / (name + ".cpp")).read_bytes())
            self.paths.append(path)
        self.report = self.root / "report.json"

    def bytes(self):
        return {str(path): path.read_bytes() for path in self.paths}

    def test_check_apply_and_idempotence_use_actual_reviewed_source_hashes(self):
        original = self.bytes()
        checked = recipe.apply(self.generator, self.bindings, self.report, check=True)
        self.assertTrue(checked["checkOnly"])
        self.assertEqual(original, self.bytes())
        result = recipe.apply(self.generator, self.bindings, self.report)
        patched = self.bytes()
        self.assertEqual(len(result["sources"]), len(self.inputs["classes"]) + 1)
        for record in result["sources"]:
            self.assertEqual(recipe.sha256(patched[record["path"]]), record["patchedSha256"])
            self.assertNotEqual(original[record["path"]], patched[record["path"]])
        again = recipe.apply(self.generator, self.bindings, self.report)
        self.assertEqual(self.bytes(), patched)
        self.assertTrue(all(record["status"] == "already-applied" for record in again["sources"]))

    def test_unknown_generated_source_cannot_partially_mutate_any_other_input(self):
        self.paths[-1].write_bytes(self.paths[-1].read_bytes() + b"\n")
        before = self.bytes()
        with self.assertRaises(ValueError): recipe.apply(self.generator, self.bindings, self.report)
        self.assertEqual(before, self.bytes())
        self.assertFalse(self.report.exists())

    def test_unknown_generator_cannot_mutate_any_generated_binding(self):
        self.generator.write_bytes(self.generator.read_bytes() + b"\n")
        before = self.bytes()
        with self.assertRaises(ValueError): recipe.apply(self.generator, self.bindings, self.report)
        self.assertEqual(before, self.bytes())
        self.assertFalse(self.report.exists())

    def test_missing_binding_cannot_partially_mutate_the_remaining_inputs(self):
        missing = self.paths.pop(); missing.unlink()
        before = self.bytes()
        with self.assertRaises(FileNotFoundError): recipe.apply(self.generator, self.bindings, self.report)
        self.assertEqual(before, self.bytes())
        self.assertFalse(self.report.exists())


if __name__ == "__main__":
    unittest.main()
