"""Read ellipse STEP and cut BREP with a separate native OCCT runtime."""
import argparse
import hashlib
import json
import math
import platform
from pathlib import Path
import cadquery as cq
import OCP
from OCP.BRepGProp import BRepGProp
from OCP.GProp import GProp_GProps

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--directory', type=Path, default=Path(__file__).resolve().parents[1] / 'reports/ellipse-profile')
args = parser.parse_args()
source = json.loads((args.directory / 'report.json').read_text())
sha = lambda path: hashlib.sha256(path.read_bytes()).hexdigest()
report = {'schema': 'datumleaf.ellipse-native/v1', 'ok': False, 'checks': {},
          'verifier': {'path': 'scripts/formcad-ellipse-native.py', 'sha256': sha(Path(__file__))},
          'environment': {'platform': platform.platform(), 'cadquery': cq.__version__, 'nativeOCP': OCP.__version__},
          'sourceReportSha256': sha(args.directory / 'report.json'),
          'limitations': ['Separate native runtime and OCCT version; not different-vendor CAD certification.']}
try:
    assert source['ok'] is True
    volume = math.pi * 20 * 10 * 8
    for name, expected, check in [('ellipse.step', volume, 'stepExport'), ('throughCut.brep', 48000 - volume, 'throughCut')]:
        path = args.directory / name
        expected_sha = source['checks'][check].get('sha256') or source['checks'][check]['brepSha256']
        assert sha(path) == expected_sha
        shape = cq.importers.importStep(str(path)).val() if name.endswith('.step') else cq.Shape.importBrep(str(path))
        assert shape.isValid() and len(shape.Solids()) == 1
        properties = GProp_GProps()
        relative_error = BRepGProp.VolumePropertiesGK_s(shape.wrapped, properties, 1e-10, False, True, True, True, False)
        assert 0 <= relative_error <= 1e-10
        assert abs(properties.Mass() - expected) < 1e-6
        report['checks'][check] = {'sha256': sha(path), 'valid': True, 'solids': 1, 'volume': properties.Mass(),
                                  'expectedVolume': expected, 'absoluteToleranceMm3': 1e-6}
    report['ok'] = True
except Exception as error:
    report['failure'] = {'message': repr(error)}
finally:
    (args.directory / 'native-readback.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps(report))
raise SystemExit(0 if report['ok'] else 1)
