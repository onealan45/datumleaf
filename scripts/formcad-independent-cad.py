#!/usr/bin/env python3
"""Read an actual FORM CAD STEP with native CadQuery/OCP, independently of WASM.

This is an independent application/import pipeline in the same OCCT family.
It is not a different-vendor or assembly/metadata interoperability certificate.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import math
import platform
import re
import sys
import traceback
from datetime import datetime, timezone
from pathlib import Path

import cadquery as cq
import OCP
from OCP.BRepAdaptor import BRepAdaptor_Surface
from OCP.GeomAbs import GeomAbs_Cylinder

ROOT = Path(__file__).resolve().parents[1]
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--step', type=Path, default=ROOT / 'artifacts/offline-plate.step')
parser.add_argument('--report', type=Path, default=ROOT / 'reports/independent-cad/report.json')
parser.add_argument('--fixture', type=Path, default=ROOT / 'reports/independent-cad/external-boss-plate.step')
args = parser.parse_args()
args.report.parent.mkdir(parents=True, exist_ok=True)

def digest(path: Path) -> dict:
    content = path.read_bytes()
    return {'path': str(path.resolve()), 'bytes': len(content), 'sha256': hashlib.sha256(content).hexdigest()}

def near(actual: float, expected: float, tolerance: float = 2e-5) -> None:
    if not math.isfinite(actual) or abs(actual - expected) > tolerance:
        raise AssertionError(f'{actual} differs from analytic {expected} by more than {tolerance}')

def inspect(shape: cq.Shape) -> dict:
    bounds = shape.BoundingBox()
    cylinders = []
    for face in shape.Faces():
        adaptor = BRepAdaptor_Surface(face.wrapped, True)
        if adaptor.GetType() == GeomAbs_Cylinder:
            cylinder = adaptor.Cylinder()
            location = cylinder.Axis().Location()
            direction = cylinder.Axis().Direction()
            cylinders.append({'radius': cylinder.Radius(), 'axisPoint': [location.X(), location.Y(), location.Z()],
                              'axisDirection': [direction.X(), direction.Y(), direction.Z()]})
    return {'valid': shape.isValid(), 'solidCount': len(shape.Solids()), 'faceCount': len(shape.Faces()),
            'volumeMm3': shape.Volume(), 'surfaceAreaMm2': shape.Area(),
            'dimensionsMm': [bounds.xlen, bounds.ylen, bounds.zlen],
            'boundsMm': [[bounds.xmin, bounds.ymin, bounds.zmin], [bounds.xmax, bounds.ymax, bounds.zmax]],
            'cylinders': sorted(cylinders, key=lambda item: item['axisPoint'][:2])}

report = {'schema': 'formcad.independent-cad/v1', 'ok': False, 'verifier': digest(Path(__file__)),
          'startedAt': datetime.now(timezone.utc).isoformat(),
          'environment': {'python': sys.version, 'platform': platform.platform(),
                          'cadquery': cq.__version__, 'nativeOCP': OCP.__version__},
          'pipeline': 'FORM CAD real browser STEP export → file → CadQuery importers.importStep → native OCP B-rep',
          'checks': {}, 'limitations': [
              'CadQuery native OCP and the browser WASM both derive from OCCT; this is not a different-vendor kernel test.',
              'The imported source case is one solid in millimetres; assembly hierarchy, names, PN, colours and PMI are not certified.',
              'The generated external fixture contains geometry only. Merely generating it does not pass T05 direct-edit workflows.',
          ]}
try:
    report['sourceStep'] = digest(args.step)
    step_text = args.step.read_text(encoding='utf-8')
    if not re.search(r'SI_UNIT\s*\(\s*\.MILLI\.\s*,\s*\.METRE\.\s*\)', step_text):
        raise AssertionError('The source STEP must explicitly declare millimetre length units.')
    shape = cq.importers.importStep(str(args.step)).val()
    evidence = inspect(shape)
    assert evidence['valid'] and evidence['solidCount'] == 1
    expected_volume = 150 * 60 * 8 - 4 * math.pi * 3**2 * 8
    near(evidence['volumeMm3'], expected_volume)
    for actual, expected in zip(evidence['dimensionsMm'], [150, 60, 8], strict=True):
        near(actual, expected)
    assert len(evidence['cylinders']) == 4
    # The browser four-hole template authors 64 x 34 mm fixed hole spacing.
    # This is the T04 exchange case; T01's edge-linked holes are a separate
    # exact-kernel fixture and must not be conflated with this template.
    expected_centers = [(-32, -17), (-32, 17), (32, -17), (32, 17)]
    for cylinder, (x, y) in zip(evidence['cylinders'], expected_centers, strict=True):
        near(cylinder['radius'], 3)
        near(cylinder['axisPoint'][0], x); near(cylinder['axisPoint'][1], y)
        near(abs(cylinder['axisDirection'][2]), 1)
        near(2 * abs(cylinder['axisPoint'][0]), 64)
        near(2 * abs(cylinder['axisPoint'][1]), 34)
    evidence['declaredLengthUnit'] = 'millimetre'
    evidence['expectedVolumeMm3'] = expected_volume
    evidence['absoluteTolerance'] = 2e-5
    report['checks']['independentPlateReadback'] = evidence

    # A foreign STEP fixture with no FORM CAD feature history. Its small boss,
    # planar faces and four cylindrical holes support subsequent T05 cases.
    plate = cq.Workplane('XY').box(100, 60, 8, centered=(True, True, False))
    plate = plate.faces('>Z').workplane().pushPoints([(-40, -20), (-40, 20), (40, -20), (40, 20)]).hole(6)
    boss = cq.Workplane('XY').workplane(offset=8).rect(20, 16).extrude(4)
    fixture = plate.union(boss).val()
    fixture_evidence = inspect(fixture)
    assert fixture_evidence['valid'] and fixture_evidence['solidCount'] == 1
    near(fixture_evidence['volumeMm3'], 100 * 60 * 8 - 4 * math.pi * 3**2 * 8 + 20 * 16 * 4)
    args.fixture.parent.mkdir(parents=True, exist_ok=True)
    cq.exporters.export(fixture, str(args.fixture), exportType='STEP')
    reread = inspect(cq.importers.importStep(str(args.fixture)).val())
    assert reread['valid'] and reread['solidCount'] == 1
    near(reread['volumeMm3'], fixture_evidence['volumeMm3'])
    report['checks']['foreignFixture'] = {**digest(args.fixture), 'generatedBy': 'CadQuery native OCP',
                                        'history': 'geometry-only STEP', 'geometry': reread}
    report['ok'] = True
except Exception as error:
    report['failure'] = {'message': str(error), 'traceback': traceback.format_exc()}
finally:
    report['finishedAt'] = datetime.now(timezone.utc).isoformat()
    args.report.write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')

print(json.dumps({'ok': report['ok'], 'report': str(args.report.resolve()),
                  'cadquery': cq.__version__, 'nativeOCP': OCP.__version__,
                  'checks': list(report['checks']), 'failure': report.get('failure', {}).get('message')}, indent=2))
sys.exit(0 if report['ok'] else 1)
