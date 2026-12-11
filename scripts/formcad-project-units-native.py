import argparse
import hashlib
import json
import re
from pathlib import Path

import cadquery as cq
import OCP


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def near(actual, expected, tolerance=1e-6):
    assert abs(actual - expected) <= tolerance, (actual, expected)


parser = argparse.ArgumentParser()
parser.add_argument('--source-report', type=Path, default=Path('reports/project-units/report.json'))
parser.add_argument('--report', type=Path, default=Path('reports/project-units/native-readback.json'))
args = parser.parse_args()
source = json.loads(args.source_report.read_text(encoding='utf8'))
report = {'schema': 'datumleaf.project-units-native/v1', 'ok': False,
          'verifier': {'path': 'scripts/formcad-project-units-native.py', 'sha256': digest(Path(__file__))},
          'sourceReport': {'path': str(args.source_report), 'sha256': digest(args.source_report)},
          'htmlSha256': source.get('htmlSha256'),
          'environment': {'cadquery': cq.__version__, 'ocp': OCP.__version__}, 'checks': {}}
# Independent rectangular-solid oracles, in physical millimetres.
expected = {'part': [([-10, -5, 0, 10, 5, 8], 20 * 10 * 8)],
            'assembly': [([-10, -5, 0, 10, 5, 8], 20 * 10 * 8), ([22, -4, 0, 34, 4, 14], 12 * 8 * 14)]}
try:
    assert source['ok'] is True
    for scope, oracle in expected.items():
        exported = [entry for entry in source['exports'] if entry['scope'] == scope]
        assert len(exported) == 1
        path = args.source_report.parent / exported[0]['path']
        assert digest(path) == exported[0]['sha256']
        assert re.search(r'SI_UNIT\(\.MILLI\.,\.METRE\.\)', path.read_text(encoding='ascii', errors='replace'))
        objects = cq.importers.importStep(str(path)).vals()
        solids = [solid for obj in objects for solid in obj.Solids()]
        solids.sort(key=lambda solid: solid.BoundingBox().xmin)
        assert len(solids) == len(oracle) and all(solid.isValid() for solid in solids)
        details = []
        for solid, (bounds, volume) in zip(solids, oracle):
            box = solid.BoundingBox()
            actual_bounds = [box.xmin, box.ymin, box.zmin, box.xmax, box.ymax, box.zmax]
            near(solid.Volume(), volume)
            for actual, value in zip(actual_bounds, bounds):
                near(actual, value)
            details.append({'volumeMm3': solid.Volume(), 'boundsMm': actual_bounds})
        if scope == 'assembly':
            near(solids[0].distance(solids[1]), 12)
        report['checks'][scope] = {'stepSha256': digest(path), 'declaredUnits': 'mm', 'bodies': details}
    report['ok'] = True
except Exception as error:
    report['failure'] = repr(error)
finally:
    args.report.parent.mkdir(parents=True, exist_ok=True)
    args.report.write_text(json.dumps(report, indent=2) + '\n', encoding='utf8')
print(json.dumps({'ok': report['ok'], 'report': str(args.report), 'checks': list(report['checks']), 'failure': report.get('failure')}))
if not report['ok']:
    raise SystemExit(1)
