#!/usr/bin/env python3
"""Read planar-face STEP edits in native OCCT and compare analytic wedge integrals."""
import argparse
import hashlib
import json
import math
from pathlib import Path
import cadquery as cq
import OCP
from OCP.BRepAdaptor import BRepAdaptor_Surface
from OCP.BRepGProp import BRepGProp
from OCP.GeomAbs import GeomAbs_Plane
from OCP.GProp import GProp_GProps


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def near(actual, expected, tolerance=2e-5):
    if not math.isfinite(actual) or abs(actual - expected) >= tolerance:
        raise AssertionError(f'{actual} != {expected}')


def oracle(angle):
    tangent = math.tan(math.radians(angle))
    base = 100 * 60 * 8 - 4 * math.pi * 3 ** 2 * 8 + 20 * 16 * 4
    volume = base - 60 * 8 ** 2 * tangent / 2
    x_moment = 60 * (50 * tangent * 8 ** 2 / 2 - tangent ** 2 * 8 ** 3 / 6)
    z_moment = (100 * 60 * 8 - 4 * math.pi * 3 ** 2 * 8) * 4 + 20 * 16 * 4 * 10 - 60 * tangent * 8 ** 3 / 3
    return volume, [-x_moment / volume, 0, z_moment / volume], [-50, -30, 0, 50 + max(0, -8 * tangent), 30, 12]


parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--source-report', type=Path, default=Path('reports/planar-face/report.json'))
parser.add_argument('--report', type=Path, default=Path('reports/planar-face/native-readback.json'))
args = parser.parse_args()
report = {'schema': 'datumleaf.planar-face-native/v1', 'ok': False,
          'verifier': {'path': 'scripts/formcad-planar-face-native.py', 'sha256': digest(Path(__file__))},
          'environment': {'cadquery': cq.__version__, 'nativeOCP': OCP.__version__}, 'checks': {}}
try:
    source = json.loads(args.source_report.read_text())
    assert source['schema'] in ['datumleaf.planar-face/v1', 'datumleaf.offline-planar-face/v1']
    assert source['ok'] is True and not source.get('error') and not source.get('failure')
    report['htmlSha256'] = source.get('htmlSha256')
    report['sourceReport'] = {'path': str(args.source_report), 'sha256': digest(args.source_report)}
    expected_angles = {'positive-five.step': 5, 'edited-ten.step': 10, 'negative-five.step': -5}
    assert {item['filename'] for item in source['exports']} == set(expected_angles)
    for item in source['exports']:
        name, angle = item['filename'], item['angle']
        assert angle == expected_angles[name]
        file = args.source_report.parent / name
        assert digest(file) == item['sha256']
        shape = cq.importers.importStep(str(file)).val()
        assert shape.isValid() and len(shape.Solids()) == 1 and len(shape.Faces()) == 15
        properties = GProp_GProps()
        relative_error = BRepGProp.VolumeProperties_s(shape.wrapped, properties, 1e-12, False, False)
        assert 0 <= relative_error <= 1e-12
        volume, center, bounds = oracle(angle)
        near(properties.Mass(), volume)
        actual_center = list(properties.CentreOfMass().Coord())
        for actual, expected in zip(actual_center, center):
            near(actual, expected, 1e-7)
        box = shape.BoundingBox()
        actual_bounds = [box.xmin, box.ymin, box.zmin, box.xmax, box.ymax, box.zmax]
        for actual, expected in zip(actual_bounds, bounds):
            near(actual, expected)
        planes = []
        for face in shape.Faces():
            surface = BRepAdaptor_Surface(face.wrapped, True)
            if surface.GetType() != GeomAbs_Plane:
                continue
            plane = surface.Plane()
            normal = list(plane.Axis().Direction().Coord())
            if normal[0] < 0:
                normal = [-value for value in normal]
            if abs(normal[0]) < 0.5 or abs(normal[2]) < 0.01:
                continue
            expected_normal = [math.cos(math.radians(angle)), 0, math.sin(math.radians(angle))]
            for actual, expected in zip(normal, expected_normal):
                near(actual, expected, 1e-7)
            point = list(plane.Location().Coord())
            near(sum(a * b for a, b in zip(point, normal)), 50 * normal[0])
            planes.append({'normal': normal, 'point': point})
        assert len(planes) == 1
        report['checks'][name] = {'sha256': digest(file), 'angle': angle, 'volume': properties.Mass(),
                                'expectedVolume': volume, 'centerOfMass': actual_center,
                                'bounds': actual_bounds, 'rotatedPlane': planes[0], 'validSolid': True}
    report['ok'] = True
except Exception as error:
    report['error'] = str(error)
args.report.parent.mkdir(parents=True, exist_ok=True)
args.report.write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps({'ok': report['ok'], 'checks': list(report['checks']), 'error': report.get('error')}))
raise SystemExit(0 if report['ok'] else 1)
