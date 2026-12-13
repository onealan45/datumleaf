import argparse
import hashlib
import json
from pathlib import Path

import cadquery as cq
import OCP


def near(actual, expected, tolerance=2e-5):
    assert abs(actual - expected) < tolerance, (actual, expected)


def read_solids(path):
    objects = cq.importers.importStep(str(path)).vals()
    solids = [solid for obj in objects for solid in obj.Solids()]
    assert solids and all(solid.isValid() for solid in solids)
    return solids


def evidence(path, solids):
    return {
        "sha256": hashlib.sha256(path.read_bytes()).hexdigest(),
        "solids": [{"volumeMm3": solid.Volume(), "faces": len(solid.Faces()),
                    "bounds": [solid.BoundingBox().xmin, solid.BoundingBox().ymin, solid.BoundingBox().zmin,
                               solid.BoundingBox().xmax, solid.BoundingBox().ymax, solid.BoundingBox().zmax]}
                   for solid in solids],
    }


parser = argparse.ArgumentParser()
parser.add_argument("--tube-dir", type=Path, default=Path("reports/prd-tube"))
parser.add_argument("--frame-dir", type=Path, default=Path("reports/prd-tube-frame"))
parser.add_argument("--report", type=Path, default=Path("reports/prd-tube/native-readback.json"))
args = parser.parse_args()
report = {"schema": "datumleaf.native-hollow-tube/v1", "ok": False,
          "verifier": {"path": "scripts/formcad-tube-native.py", "sha256": hashlib.sha256(Path(__file__).read_bytes()).hexdigest()},
          "environment": {"cadquery": cq.__version__, "ocp": OCP.__version__}, "checks": {}}
try:
    for name, start, end in [("original", 0, 120), ("treated", 10, 195)]:
        path = args.tube_dir / ("tube-" + name + ".step")
        solids = read_solids(path)
        assert len(solids) == 1
        solid = solids[0]
        near(solid.Volume(), 304 * (end - start))
        near(solid.BoundingBox().zmin, start)
        near(solid.BoundingBox().zmax, end)
        for fraction in [0.01, 0.25, 0.5, 0.75, 0.99]:
            z = start + fraction * (end - start)
            assert not solid.isInside((0, 0, z), 1e-7)
            assert solid.isInside((19, 0, z), 1e-7)
            assert solid.isInside((0, -19, z), 1e-7)
            assert not solid.isInside((21, 0, z), 1e-7)
        assert sum(len(face.Wires()) == 2 for face in solid.Faces()) == 2
        report["checks"][name] = evidence(path, solids)

    path = args.tube_dir / "tube-capped.step"
    solids = read_solids(path)
    assert len(solids) == 2
    cap, tube = sorted(solids, key=lambda solid: solid.Volume())
    near(cap.Volume(), 1600 * 3)
    near(tube.Volume(), 304 * 180)
    assert cap.isInside((0, 0, 181.5), 1e-7)
    assert not tube.isInside((0, 0, 90), 1e-7)
    near(cap.distance(tube), 0)
    near(cap.intersect(tube).Volume(), 0)
    report["checks"]["closurePlate"] = evidence(path, solids)

    path = args.frame_dir / "frame-resized.step"
    solids = read_solids(path)
    assert len(solids) == 4
    actual_volumes = sorted(solid.Volume() for solid in solids)
    for actual, expected in zip(actual_volumes, [304 * 660, 304 * 660, 304 * 860, 304 * 860]):
        near(actual, expected)
    for solid in solids:
        box = solid.BoundingBox()
        center = [(box.xmin + box.xmax) / 2, (box.ymin + box.ymax) / 2, 0]
        assert not solid.isInside(tuple(center), 1e-7)
        wall = list(center)
        wall[1 if box.xlen > box.ylen else 0] = (box.ymin if box.xlen > box.ylen else box.xmin) + 1
        assert solid.isInside(tuple(wall), 1e-7)
        assert sum(len(face.Wires()) == 2 for face in solid.Faces()) == 2
    touching_pairs = 0
    for index, left in enumerate(solids):
        for right in solids[index + 1:]:
            near(left.intersect(right).Volume(), 0)
            if left.distance(right) < 1e-6:
                touching_pairs += 1
    assert touching_pairs == 4
    report["checks"]["miterFrame"] = {**evidence(path, solids), "touchingPairs": touching_pairs,
                                        "pairwiseOverlapMm3": 0, "eachCenterVoid": True}
    report["ok"] = True
except Exception as error:
    report["failure"] = repr(error)
finally:
    args.report.parent.mkdir(parents=True, exist_ok=True)
    args.report.write_text(json.dumps(report, indent=2) + "\n", encoding="utf8")
print(json.dumps({"ok": report["ok"], "report": str(args.report), "checks": list(report["checks"]), "failure": report.get("failure")}))
if not report["ok"]:
    raise SystemExit(1)
