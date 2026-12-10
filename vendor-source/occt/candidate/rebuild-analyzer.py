#!/usr/bin/env python3
"""Recompile the one reviewed owned Analyzer binding inside the pinned image."""
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys

SOURCE = Path('/opencascade.js/src')
BINDING = Path('/opencascade.js/build/bindings/BRepCheck/BRepCheck_Analyzer.hxx/BRepCheck_Analyzer.cpp')
OBJECT = Path(str(BINDING) + '.o')
OUT = Path('/src')
OLD_OBJECT_SHA256 = '7b442cf4f546c7bf4daa32b0970cc9d999fa0359130666e9b8c1f40c5aa4d0fb'


def identity(path):
    data = path.read_bytes()
    return {'path': str(path), 'bytes': len(data), 'sha256': hashlib.sha256(data).hexdigest()}


def main():
    if os.environ.get('threading') != 'single-threaded':
        raise ValueError('Analyzer rebuild requires the pinned single-threaded image')
    original_object = identity(OBJECT)
    if original_object['sha256'] != OLD_OBJECT_SHA256:
        raise ValueError('Unexpected original Analyzer object; refuse to reuse a candidate container')
    original_dir, patched_dir = OUT / 'analyzer-original', OUT / 'analyzer-patched'
    if original_dir.exists() or patched_dir.exists():
        raise ValueError('Analyzer rebuild must start in a fresh output directory')
    patch_command = [sys.executable, str(OUT / 'analyzer-lifetime.py'),
                     '--generator', str(SOURCE / 'bindings.py'), '--binding', str(BINDING),
                     '--report', str(OUT / 'analyzer-lifetime-patch.json')]
    subprocess.check_call(patch_command + ['--check'])
    original_dir.mkdir(); patched_dir.mkdir()
    for path in [SOURCE / 'bindings.py', BINDING, OBJECT]:
        shutil.copyfile(path, original_dir / path.name)
    subprocess.check_call(patch_command)
    # The image already contains compiled binding objects. Patching its Python
    # generator alone would still link the old no-op destructor; remove and
    # rebuild this exact object with the original compiler/flags instead.
    OBJECT.unlink()
    sys.path.insert(0, str(SOURCE))
    from compileBindings import buildOneFile
    buildOneFile({'threading': 'single-threaded'}, str(BINDING))
    rebuilt_object = identity(OBJECT)
    if rebuilt_object['sha256'] == OLD_OBJECT_SHA256 or rebuilt_object['bytes'] == 0:
        raise ValueError('Analyzer object did not change after its required recompilation')
    for path in [SOURCE / 'bindings.py', BINDING, OBJECT]:
        shutil.copyfile(path, patched_dir / path.name)
    report = {'schema': 'datumleaf.analyzer-rebuild/v1', 'ok': True,
              'class': 'BRepCheck_Analyzer', 'bindingRecompiled': True,
              'patcher': identity(OUT / 'analyzer-lifetime.py'), 'rebuildScript': identity(Path(__file__)),
              'compilerDriver': identity(SOURCE / 'compileBindings.py'),
              'source': identity(BINDING), 'originalObject': original_object,
              'rebuiltObject': rebuilt_object,
              'linkEvidenceRequired': 'The actual linker manifest must include rebuiltObject.path with its exact hash.'}
    (OUT / 'analyzer-rebuild.json').write_text(json.dumps(report, indent=2, sort_keys=True) + '\n', encoding='utf-8')
    print(json.dumps(report, sort_keys=True))


if __name__ == '__main__':
    main()
