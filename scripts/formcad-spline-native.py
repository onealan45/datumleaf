"""Independently read the exact spline STEP and cut BREP with native OCCT."""
import argparse
import hashlib
import json
import platform
from pathlib import Path
import cadquery as cq
import OCP
from OCP.BRepGProp import BRepGProp
from OCP.GProp import GProp_GProps

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--directory', type=Path, default=Path(__file__).resolve().parents[1] / 'reports/spline-profile')
args = parser.parse_args()
source = json.loads((args.directory / 'report.json').read_text())
report = {'schema': 'datumleaf.spline-native/v1', 'ok': False, 'environment': {'platform': platform.platform(), 'cadquery': cq.__version__, 'nativeOCP': OCP.__version__},
          'verifier': {'path': 'scripts/formcad-spline-native.py', 'sha256': hashlib.sha256(Path(__file__).read_bytes()).hexdigest()}, 'checks': {},
          'limitations': ['Independent native runtime and OCCT version; not a different-vendor certification.']}
try:
    assert source['ok'] is True
    for name, expected in [('spline.step', 6560 / 3), ('spline-cut.brep', 19200 - 6560 / 3)]:
        path = args.directory / name
        sha = hashlib.sha256(path.read_bytes()).hexdigest()
        recorded = source['checks']['exportStep']['sha256'] if name.endswith('.step') else source['checks']['throughCut']['brepSha256']
        assert sha == recorded
        shape = cq.importers.importStep(str(path)).val() if name.endswith('.step') else cq.Shape.importBrep(str(path))
        assert shape.isValid() and len(shape.Solids()) == 1
        properties = GProp_GProps()
        relative_error = BRepGProp.VolumeProperties_s(shape.wrapped, properties, 1e-8, True, False)
        assert 0 <= relative_error <= 1e-8
        assert abs(properties.Mass() - expected) < 1e-6
        report['checks'][name] = {'sha256': sha, 'valid': True, 'solids': 1, 'volume': properties.Mass(), 'expectedVolume': expected, 'absoluteToleranceMm3': 1e-6}
    report['ok'] = True
except Exception as error:
    report['failure'] = {'message': repr(error)}
finally:
    (args.directory / 'native-readback.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps(report))
raise SystemExit(0 if report['ok'] else 1)
