#!/usr/bin/env python3
"""Verify the committed core, its source recipe and recorded actual build evidence."""
import argparse
import hashlib
import json
import math
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--rebuilt', type=Path, help='Compare ten payloads and actual native gates from another fresh build.')
args = parser.parse_args()
record = json.loads((ROOT / 'vendor-source/occt/adopted-build.json').read_text(encoding='utf-8'))
assert record['schema'] == 'datumleaf.adopted-occt/v1'


def check(path, expected):
    data = path.read_bytes()
    assert len(data) == expected['bytes'], f'Wrong size: {path}'
    assert hashlib.sha256(data).hexdigest() == expected['sha256'], f'Wrong SHA-256: {path}'


def identity(path):
    return {'bytes': path.stat().st_size, 'sha256': hashlib.sha256(path.read_bytes()).hexdigest()}


def read(path):
    return json.loads(path.read_text(encoding='utf-8'))


def plain(item):
    return {key: item[key] for key in ['bytes', 'sha256']}


def index(items, key):
    result = {item[key]: item for item in items}
    assert len(result) == len(items), f'Duplicate {key} in evidence'
    return result


CANDIDATE = 'vendor-source/occt/candidate/'
TOPO = {'TopoDS_' + name for name in ['CompSolid', 'Compound', 'Edge', 'Face', 'Shape', 'Shell', 'Solid', 'Vertex', 'Wire']}
GP = {'gp_' + name for name in ['Pnt', 'XYZ', 'Trsf', 'Vec', 'Dir', 'Ax1', 'Ax2']}
BUILDERS = {'BRepFilletAPI_MakeFillet', 'BRepFilletAPI_MakeChamfer'}
OWNERS = TOPO | GP | BUILDERS | {'HLRBRep_HLRToShape'}


def verifier(report, filename):
    declared = report['verifier']
    assert declared.get('path') == CANDIDATE + filename or declared.get('name') == filename
    assert declared['sha256'] == recipes[CANDIDATE + filename]['sha256'], f'Stale verifier: {filename}'


def native_owner_gates(directory, prefix):
    def load(name):
        result = read(directory / (prefix + name + '.json'))
        assert result['ok'] is True, f'Failed actual native gate: {prefix}{name}'
        assert result['moduleSha256'] == payloads['replicad_iges_candidate.js']['sha256']
        assert result['wasmSha256'] == payloads['replicad_iges_candidate.wasm']['sha256']
        verifier(result, 'verify-' + name + '.mjs')
        return result

    shapes = load('shape-lifetime')
    assert shapes['schema'] == 'datumleaf.owned-shape-lifetime/v1' and shapes['failures'] == []
    assert shapes['policy']['warmupIterations'] == 64 and shapes['policy']['measuredIterations'] == 2000
    assert shapes['policy']['maximumHeapGrowthBytes'] == 8 * 1024 * 1024
    checks = shapes['checks']
    assert set(checks['classes']) == TOPO
    assert all(item == {'aliasLifetimes': 2064, 'retainedPartners': 2064} for item in checks['classes'].values())
    assert checks['validChecks'] == 4128 and checks['volumeChecks'] == 9 and checks['inputBrepUnchangedChecks'] == 9
    assert checks['heapGrowthBytes'] == 0 and checks['hlrOwner']['ok'] is True
    assert [step['refCount'] for step in checks['hlrOwner']['steps']] == [0, 1, 2, 2, 2, 1, 2, 1]

    builders = load('builder-lifetime')
    assert builders['schema'] == 'datumleaf.owned-builder-lifetime/v1'
    assert set(builders['policy']['classes']) == BUILDERS
    assert builders['policy']['warmupIterations'] == 64 and builders['policy']['measuredIterations'] == 2000
    assert builders['policy']['maximumHeapGrowthBytes'] == 8 * 1024 * 1024
    cases = index(builders['cases'], 'class')
    assert set(cases) == BUILDERS
    for name, case in cases.items():
        assert case['ok'] is True and case['freshWasmAllocator'] is True and case['sourceStillValid'] is True
        assert case['heapGrowthBytes'] == 0 and abs(case['sourceVolumeMm3'] - 1000) < 1e-6
        retained = case['retainedResult']
        assert all(retained[key] is True for key in ['valid', 'brepUnchangedAfterLastOwner', 'clonePreserved'])
        expected = 1000 - 10 * (1 - math.pi / 4) if name.endswith('MakeFillet') else 995
        assert abs(retained['actualVolumeMm3'] - expected) < 1e-6 and abs(retained['expectedVolumeMm3'] - expected) < 1e-6
        assert case['samples'][0]['iteration'] == 0 and case['samples'][-1]['iteration'] == 2000

    geometric = load('geometric-value-lifetime')
    assert geometric['schema'] == 'datumleaf.geometric-value-lifetime/v1'
    policy = geometric['policy']
    assert set(policy['classes']) == GP and policy['warmupIterations'] == 256
    assert policy['measuredIterationsPerMode'] == 1000000 and policy['maximumHeapGrowthBytes'] == 8 * 1024 * 1024
    assert policy['freshProcessPerClass'] is True
    cases = index(geometric['cases'], 'class')
    assert set(cases) == GP
    for name, case in cases.items():
        assert all(case[key] is True for key in ['ok', 'sourcesUnchanged', 'cloneAndRetainedPartnerPreserved', 'freshProcess'])
        assert case['processExitCode'] == 0
        child_path = directory / (prefix + 'geometric-value-lifetime-cases') / (name + '.json')
        assert identity(child_path)['sha256'] == case['reportSha256'], f'Missing/stale fresh-process result: {name}'
        child = read(child_path)
        assert child['ok'] is True and child['moduleSha256'] == geometric['moduleSha256'] and child['wasmSha256'] == geometric['wasmSha256']
        assert child['verifier'] == geometric['verifier'] and child['policy'] == policy and len(child['cases']) == 1
        assert all(case[key] == value for key, value in child['cases'][0].items()), f'Aggregate replaced child result: {name}'
        modes = index(case['modes'], 'mode')
        assert set(modes) == {'constructor', 'getter'}
        for mode in modes.values():
            assert mode['valuesUnchanged'] is True and mode['withinMemoryBound'] is True and mode['heapGrowthBytes'] == 0
            assert mode['samples'][0]['iteration'] == 0 and mode['samples'][-1]['iteration'] == 1000000
            assert all(sample['heapBytes'] == mode['baselineHeapBytes'] for sample in mode['samples'])


payloads = {item['name']: item for item in record['payloads']}
assert len(payloads) == len(record['payloads']) == 10
assert set(payloads) == {'replicad_iges_candidate.js', 'replicad_iges_candidate.wasm', 'replicad_iges_candidate.d.ts',
    'replicad_iges_candidate.js.link-inputs.json', 'determinism-inputs.json', 'occt-source-inputs.tar.gz',
    'analyzer-lifetime-patch.json', 'analyzer-rebuild.json', 'shape-lifetime-patch.json', 'shape-rebuild.json'}
assert record['allOcctObjectsRecompiled'] is False
assert record['image'] == read(ROOT / 'vendor-source/occt/provenance.json')['image']['reference']
assert record['vendorMapping'] == {'replicad_iges_candidate.js': 'src/static/vendor/replicad-oc.module.js',
    'replicad_iges_candidate.wasm': 'src/static/vendor/replicad_single.wasm'}
for name, path in record['vendorMapping'].items():
    check(ROOT / path, payloads[name])
recipes = index(record['recipeFiles'], 'path')
required_recipes = {path.relative_to(ROOT).as_posix() for path in (ROOT / CANDIDATE).iterdir()
                    if path.is_file() and path.name != 'README.md'}
required_recipes.update('vendor-source/occt/' + name for name in ['custom_build_single.yml', 'Dockerfile.upstream',
    'provenance.json', 'LICENSE-opencascadejs.txt', 'LICENSE-replicad-opencascadejs.txt', 'image-manifest.json', 'image-config.json'])
assert set(recipes) == required_recipes
evidence_records = index(record['evidence'], 'path')
for item in record['recipeFiles'] + record['evidence']:
    check(ROOT / item['path'], item)
evidence = ROOT / 'vendor-source/occt/adopted-evidence'
reproducibility = json.loads((evidence / 'reproducibility.json').read_text(encoding='utf-8'))
assert reproducibility['ok'] is True and not reproducibility['errors']
assert set(reproducibility['files']) == set(payloads)
common_evidence = {'reproducibility.json', 'analyzer-rebuild.json', 'analyzer-lifetime-patch.json', 'determinism-inputs.json',
                   'shape-lifetime-patch.json', 'shape-rebuild.json', 'replicad_iges_candidate.js.link-inputs.json'}
required_evidence = set(common_evidence)
for prefix in ['first-', 'repeat-']:
    required_evidence.update(prefix + name + '.json' for name in ['wasm-report', 'native-readback', 'analyzer-lifetime',
                             'shape-lifetime', 'builder-lifetime', 'geometric-value-lifetime'])
    required_evidence.update(prefix + 'geometric-value-lifetime-cases/' + name + '.json' for name in GP)
assert set(evidence_records) == {'vendor-source/occt/adopted-evidence/' + name for name in required_evidence}
for name, payload in payloads.items():
    compared = reproducibility['files'][name]
    assert compared['byteIdentical'] is True
    assert compared['first'] == compared['second'] == {key: payload[key] for key in ['bytes', 'sha256']}
    if name in common_evidence:
        check(evidence / name, payload)
assert plain(record['sourceArchive']) == plain(payloads['occt-source-inputs.tar.gz'])

# Patch text alone is insufficient: the actual link must contain every rebuilt
# owner object exactly once, with the current source/patch/compiler identities.
shape_inputs = read(ROOT / CANDIDATE / 'shape-lifetime-inputs.json')
assert set(shape_inputs['classes']) == OWNERS
shapes = read(evidence / 'shape-rebuild.json')
patch = read(evidence / 'shape-lifetime-patch.json')
assert patch['ok'] is True and patch['checkOnly'] is False and patch['classes'] == sorted(OWNERS)
assert patch['inputsSha256'] == recipes[CANDIDATE + 'shape-lifetime-inputs.json']['sha256']
assert patch['patcherSha256'] == recipes[CANDIDATE + 'shape-lifetime.py']['sha256']
assert shapes['ok'] is True and shapes['bindingsRecompiled'] is True and shapes['classes'] == sorted(OWNERS)
for field, filename in [('inputs', 'shape-lifetime-inputs.json'), ('patcher', 'shape-lifetime.py'), ('rebuildScript', 'rebuild-shape-lifetime.py')]:
    assert plain(shapes[field]) == plain(recipes[CANDIDATE + filename]), f'Different rebuild source: {field}'
assert shapes['compilerDriver']['sha256'] == shape_inputs['compilerDriverSha256']
assert shapes['generator']['sha256'] == shape_inputs['generatorPatchedSha256']
linker = read(evidence / 'replicad_iges_candidate.js.link-inputs.json')
objects = index(linker['objects'], 'path')
assert [value for value in linker['command'] if value.endswith('.o')] == list(objects)
deterministic = read(evidence / 'determinism-inputs.json')
assert linker['environment'] == deterministic['environment']
assert plain(linker['recipe']) == identity(evidence / 'determinism-inputs.json')
assert plain(deterministic['helper']) == plain(recipes[CANDIDATE + 'deterministic-build.py'])
assert plain(linker['config']) == plain(recipes[CANDIDATE + 'custom_build_iges.yml'])
rebuilt_owners = index(shapes['objects'], 'class')
assert set(rebuilt_owners) == OWNERS and linker['rebuiltOwnedShapes']['objects'] == shapes['objects']
assert linker['rebuiltOwnedShapes']['report'] == identity(evidence / 'shape-rebuild.json')
for name, item in rebuilt_owners.items():
    expected = shape_inputs['classes'][name]
    assert item['source']['path'] == expected['path'] and item['source']['sha256'] == expected['sourcePatched']
    assert item['originalObject']['sha256'] == expected['objectOriginal']
    assert item['rebuiltObject']['path'] == expected['path'] + '.o' and item['rebuiltObject']['sha256'] != expected['objectOriginal']
    assert objects.get(item['rebuiltObject']['path']) == item['rebuiltObject'], f'Missing/old linked owner: {name}'
analyzer = read(evidence / 'analyzer-rebuild.json')
assert analyzer['ok'] is True and analyzer['bindingRecompiled'] is True
assert objects.get(analyzer['rebuiltObject']['path']) == analyzer['rebuiltObject']
assert linker['rebuiltOwnedAnalyzer']['object'] == analyzer['rebuiltObject']
assert linker['rebuiltOwnedAnalyzer']['report'] == identity(evidence / 'analyzer-rebuild.json')

run_inputs = [(evidence, 'first-'), (evidence, 'repeat-')]
if args.rebuilt:
    for name, expected in payloads.items():
        check(args.rebuilt / name, expected)
    run_inputs.append((args.rebuilt, ''))
for directory, prefix in run_inputs:
    wasm = read(directory / (prefix + 'wasm-report.json'))
    native = read(directory / (prefix + 'native-readback.json'))
    lifetime = read(directory / (prefix + 'analyzer-lifetime.json'))
    assert wasm['ok'] and native['ok'] and lifetime['ok']
    for result in [wasm, native]:
        assert result['glue']['sha256'] == payloads['replicad_iges_candidate.js']['sha256']
        assert result['wasm']['sha256'] == payloads['replicad_iges_candidate.wasm']['sha256']
    verifier(wasm, 'verify-wasm.mjs')
    verifier(native, 'candidate.py')
    assert plain(wasm['config']) == plain(recipes[CANDIDATE + 'custom_build_iges.yml'])
    assert plain(native['wasmReport']) == identity(directory / (prefix + 'wasm-report.json'))
    assert plain(native['sourceArchive']) == plain(record['sourceArchive'])
    assert native['image']['reference'] == record['image'] and native['image']['platform'] == 'linux/amd64'
    assert lifetime['moduleSha256'] == payloads['replicad_iges_candidate.js']['sha256']
    assert lifetime['wasmSha256'] == payloads['replicad_iges_candidate.wasm']['sha256']
    assert lifetime['checks']['heapGrowthBytes'] == 0 and lifetime['checks']['invalidChecks'] == 9
    assert lifetime['policy']['warmupIterations'] == 64 and lifetime['policy']['measuredIterations'] == 2000
    assert lifetime['policy']['maximumHeapGrowthBytes'] == 8 * 1024 * 1024
    assert lifetime['checks']['validChecks'] == 2065 and lifetime['checks']['inputBrepUnchanged'] is True
    assert lifetime['checks']['validBox'] is True and lifetime['checks']['openSolidRejected'] is True
    assert abs(lifetime['checks']['volumeMm3'] - 1000) < 1e-6
    assert set(wasm['checks']) == {'solid-mm', 'solid-inch', 'open-face-mm', 'directFaceOffset', 'invalidRejected', 'nativeNamedStep'}
    assert set(native['checks']) == {'solid-mm', 'solid-inch', 'open-face-mm', 'direct-radius'}
    native_owner_gates(directory, prefix)
print(json.dumps({'ok': True, 'vendorPayloads': len(record['vendorMapping']),
                  'recipeFiles': len(record['recipeFiles']), 'evidenceFiles': len(record['evidence']),
                  'verifiedNativeOwnerClasses': 20, 'recordedFreshBuilds': 2,
                  'rebuiltPayloadsCompared': len(payloads) if args.rebuilt else 0}))
