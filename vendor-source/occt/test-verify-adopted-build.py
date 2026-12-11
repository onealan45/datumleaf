#!/usr/bin/env python3
"""Reject missing, stale or internally forged native-adoption evidence."""
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]
BASE = Path('vendor-source/occt')
EVIDENCE = BASE / 'adopted-evidence'


def read(path):
    return json.loads(path.read_text(encoding='utf-8'))


def write(path, value):
    path.write_text(json.dumps(value, indent=2) + '\n', encoding='utf-8')


def identity(path):
    data = path.read_bytes()
    return {'bytes': len(data), 'sha256': hashlib.sha256(data).hexdigest()}


class AdoptionEvidence(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory(prefix='datumleaf-adoption-test-')
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.record = read(ROOT / BASE / 'adopted-build.json')
        paths = set(self.record['vendorMapping'].values())
        paths.update(item['path'] for item in self.record['recipeFiles'] + self.record['evidence'])
        paths.add((BASE / 'verify-adopted-build.py').as_posix())
        for relative in paths:
            destination = self.root / relative
            destination.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(ROOT / relative, destination)

    def gate(self, expected_success=False):
        write(self.root / BASE / 'adopted-build.json', self.record)
        result = subprocess.run([sys.executable, str(self.root / BASE / 'verify-adopted-build.py')],
                                capture_output=True, text=True, encoding='utf-8', timeout=30)
        self.assertEqual(result.returncode == 0, expected_success, result.stdout + result.stderr)
        return result

    def change_evidence(self, name, edit, payload=False):
        path = self.root / EVIDENCE / name
        report = read(path)
        edit(report)
        write(path, report)
        changed = identity(path)
        relative = (EVIDENCE / name).as_posix()
        next(item for item in self.record['evidence'] if item['path'] == relative).update(changed)
        if payload:
            next(item for item in self.record['payloads'] if item['name'] == name).update(changed)

            def forge_comparison(comparison):
                comparison['files'][name]['first'] = changed.copy()
                comparison['files'][name]['second'] = changed.copy()

            self.change_evidence('reproducibility.json', forge_comparison)

    def test_committed_evidence_passes(self):
        result = self.gate(expected_success=True)
        self.assertEqual(json.loads(result.stdout)['verifiedNativeOwnerClasses'], 20)

    def test_removed_repeat_owner_evidence_is_rejected(self):
        relative = (EVIDENCE / 'repeat-shape-lifetime.json').as_posix()
        (self.root / relative).unlink()
        self.record['evidence'] = [item for item in self.record['evidence'] if item['path'] != relative]
        self.gate()

    def test_forged_success_with_leaking_hlr_owner_is_rejected(self):
        self.change_evidence('first-shape-lifetime.json',
                             lambda report: report['checks']['hlrOwner']['steps'][5].update(refCount=2))
        self.gate()

    def test_missing_geometric_class_is_rejected(self):
        self.change_evidence('repeat-geometric-value-lifetime.json', lambda report: report['cases'].pop())
        self.gate()

    def test_stale_verifier_is_rejected(self):
        self.change_evidence('first-builder-lifetime.json',
                             lambda report: report['verifier'].update(sha256='0' * 64))
        self.gate()

    def test_old_object_in_forged_byte_identical_link_is_rejected(self):
        owner = read(self.root / BASE / 'candidate/shape-lifetime-inputs.json')['classes']['TopoDS_Shape']

        def restore_noop_object(report):
            item = next(item for item in report['objects'] if item['path'] == owner['path'] + '.o')
            item['sha256'] = owner['objectOriginal']

        self.change_evidence('replicad_iges_candidate.js.link-inputs.json', restore_noop_object, payload=True)
        self.gate()

    def test_stale_fresh_process_child_is_rejected(self):
        self.change_evidence('first-geometric-value-lifetime.json',
                             lambda report: report['cases'][0].update(reportSha256='0' * 64))
        self.gate()

    def test_missing_application_wasm_mapping_is_rejected(self):
        del self.record['vendorMapping']['replicad_iges_candidate.wasm']
        self.gate()

    def test_changed_recipe_cannot_reuse_old_recompile_evidence(self):
        relative = 'vendor-source/occt/candidate/shape-lifetime.py'
        path = self.root / relative
        path.write_text(path.read_text(encoding='utf-8') + '\n# Changed after the recorded build.\n', encoding='utf-8')
        next(item for item in self.record['recipeFiles'] if item['path'] == relative).update(identity(path))
        self.gate()


if __name__ == '__main__':
    unittest.main()
