#!/usr/bin/env python3
"""Verify the committed core, its source recipe and recorded actual build evidence."""
import argparse
import hashlib
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--rebuilt', type=Path, help='Also compare all eight payloads in an actual fresh build directory.')
args = parser.parse_args()
record = json.loads((ROOT / 'vendor-source/occt/adopted-build.json').read_text(encoding='utf-8'))
assert record['schema'] == 'datumleaf.adopted-occt/v1'


def check(path, expected):
    data = path.read_bytes()
    assert len(data) == expected['bytes'], f'Wrong size: {path}'
    assert hashlib.sha256(data).hexdigest() == expected['sha256'], f'Wrong SHA-256: {path}'


payloads = {item['name']: item for item in record['payloads']}
assert len(payloads) == 8
for name, path in record['vendorMapping'].items():
    check(ROOT / path, payloads[name])
for item in record['recipeFiles'] + record['evidence']:
    check(ROOT / item['path'], item)
evidence = ROOT / 'vendor-source/occt/adopted-evidence'
reproducibility = json.loads((evidence / 'reproducibility.json').read_text(encoding='utf-8'))
assert reproducibility['ok'] is True and not reproducibility['errors']
for name, payload in payloads.items():
    compared = reproducibility['files'][name]
    assert compared['byteIdentical'] is True
    assert compared['first'] == compared['second'] == {key: payload[key] for key in ['bytes', 'sha256']}
for prefix in ['first', 'repeat']:
    wasm = json.loads((evidence / f'{prefix}-wasm-report.json').read_text(encoding='utf-8'))
    native = json.loads((evidence / f'{prefix}-native-readback.json').read_text(encoding='utf-8'))
    lifetime = json.loads((evidence / f'{prefix}-analyzer-lifetime.json').read_text(encoding='utf-8'))
    assert wasm['ok'] and native['ok'] and lifetime['ok']
    for result in [wasm, native]:
        assert result['glue']['sha256'] == payloads['replicad_iges_candidate.js']['sha256']
        assert result['wasm']['sha256'] == payloads['replicad_iges_candidate.wasm']['sha256']
    assert native['sourceArchive']['sha256'] == record['sourceArchive']['sha256']
    assert lifetime['moduleSha256'] == payloads['replicad_iges_candidate.js']['sha256']
    assert lifetime['wasmSha256'] == payloads['replicad_iges_candidate.wasm']['sha256']
    assert lifetime['checks']['heapGrowthBytes'] == 0 and lifetime['checks']['invalidChecks'] == 9
    assert lifetime['policy']['measuredIterations'] == 2000 and lifetime['checks']['inputBrepUnchanged']
    assert 'nativeNamedStep' in wasm['checks']
if args.rebuilt:
    for name, expected in payloads.items():
        check(args.rebuilt / name, expected)
print(json.dumps({'ok': True, 'vendorPayloads': len(record['vendorMapping']),
                  'recipeFiles': len(record['recipeFiles']), 'evidenceFiles': len(record['evidence']),
                  'rebuiltPayloadsCompared': len(payloads) if args.rebuilt else 0}))
