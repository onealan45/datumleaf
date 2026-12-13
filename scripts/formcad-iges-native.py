#!/usr/bin/env python3
"""Generate native IGES fixtures or read actual application IGES exports."""
import argparse
import hashlib
import json
import math
import platform
import sys
import traceback
from pathlib import Path

import cadquery as cq
import OCP
from OCP.BRepAdaptor import BRepAdaptor_Surface
from OCP.GeomAbs import GeomAbs_Cylinder
from OCP.IGESControl import IGESControl_Reader, IGESControl_Writer
from OCP.IFSelect import IFSelect_RetDone
from OCP.Interface import Interface_Static

ROOT = Path(__file__).resolve().parents[1]
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("stage", choices=["fixtures", "readback"])
parser.add_argument("--directory", type=Path,
                    help="Fixture output directory, or exported IGES directory for readback (defaults beside the browser report).")
parser.add_argument("--browser-report", type=Path, default=ROOT / "reports/offline-iges/report.json")
parser.add_argument("--report", type=Path, default=ROOT / "reports/offline-iges/native-readback.json")
args = parser.parse_args()
if args.directory is None:
    args.directory = ROOT / "tests/fixtures/iges" if args.stage == "fixtures" else args.browser_report.parent


def digest(path):
    data = path.read_bytes()
    return {"name": path.name, "bytes": len(data), "sha256": hashlib.sha256(data).hexdigest()}


def expected_cases():
    solid = {"kind": "solid", "volume": 100*60*8 - 4*math.pi*3**2*8 + 20*16*4,
             "bounds": [[-50,-30,0],[50,30,12]], "cylinders": [{"xy":[x,y],"radius":3} for x,y in [(-40,-20),(-40,20),(40,-20),(40,20)]]}
    face = {"kind":"surface", "area":200, "bounds":[[-10,-5,0],[10,5,0]], "cylinders":[]}
    raised = {**face, "bounds":[[-10,-5,30],[10,5,30]]}
    return {"solid-mm": [solid], "solid-inch": [solid], "open-face-mm": [face], "mixed-mm": [solid, raised]}


def read_iges(path):
    reader = IGESControl_Reader()
    assert Interface_Static.SetCVal_s("xstep.cascade.unit", "MM")
    reader.SetReadVisible(False)
    assert reader.ReadFile(str(path.resolve())) == IFSelect_RetDone
    assert reader.TransferRoots() > 0
    shape = cq.Shape.cast(reader.OneShape())
    assert shape.isValid()
    solids = shape.Solids()
    solid_faces = [face for solid in solids for face in solid.Faces()]
    surfaces = [face for face in shape.Faces() if not any(face.wrapped.IsSame(other.wrapped) for other in solid_faces)]
    return [*( ("solid", solid) for solid in solids), *( ("surface", face) for face in surfaces)]


def verify_geometry(path, expected):
    bodies = read_iges(path)
    assert len(bodies) == len(expected), (path.name, "body count", len(bodies), len(expected))
    evidence = []
    for (kind, shape), wanted in zip(bodies, expected, strict=True):
        assert kind == wanted["kind"] and shape.isValid()
        bounds = shape.BoundingBox()
        actual_bounds = [[bounds.xmin,bounds.ymin,bounds.zmin],[bounds.xmax,bounds.ymax,bounds.zmax]]
        assert max(abs(a-b) for aa,bb in zip(actual_bounds,wanted["bounds"]) for a,b in zip(aa,bb)) < 1e-5
        measured = shape.Volume() if kind == "solid" else shape.Area()
        assert abs(measured - wanted["volume" if kind == "solid" else "area"]) < 1e-4
        cylinders = []
        for face in shape.Faces():
            surface = BRepAdaptor_Surface(face.wrapped, True)
            if surface.GetType() == GeomAbs_Cylinder:
                cylinder = surface.Cylinder(); point = cylinder.Axis().Location()
                cylinders.append({"xy":[point.X(),point.Y()], "radius":cylinder.Radius()})
        assert len(cylinders) == len(wanted["cylinders"])
        for cylinder in wanted["cylinders"]:
            matches = [c for c in cylinders if all(abs(a-b) < 1e-5 for a,b in zip(c["xy"],cylinder["xy"]))]
            assert len(matches) == 1 and abs(matches[0]["radius"]-cylinder["radius"]) < 1e-6
        evidence.append({"kind":kind,"valid":True,"bounds":actual_bounds,"measure":measured,"cylinders":cylinders})
    return evidence


report = {"schema":"formcad.iges-native/v1", "ok":False, "stage":args.stage, "verifier":digest(Path(__file__)),
          "environment":{"python":sys.version,"platform":platform.platform(),"cadquery":cq.__version__,"nativeOCP":OCP.__version__},
          "checks":{}, "limitations":["Native OCP and WASM share the OCCT family; this is not a different-vendor certification."]}
try:
    cases = expected_cases()
    if args.stage == "fixtures":
        args.directory.mkdir(parents=True, exist_ok=True)
        plate = cq.Workplane("XY").box(100,60,8,centered=(True,True,False))
        plate = plate.faces(">Z").workplane().pushPoints([(-40,-20),(-40,20),(40,-20),(40,20)]).hole(6)
        solid = plate.union(cq.Workplane("XY").workplane(offset=8).rect(20,16).extrude(4)).val()
        face = cq.Face.makeFromWires(cq.Workplane("XY").rect(20,10).val())
        sources = {"solid-mm":("MM",[solid]),"solid-inch":("INCH",[solid]),"open-face-mm":("MM",[face]),"mixed-mm":("MM",[solid,face.translate((0,0,30))])}
        fixtures = []
        for name,(unit,shapes) in sources.items():
            path = args.directory / (name + ".igs")
            writer = IGESControl_Writer(unit,1)
            assert Interface_Static.SetCVal_s("xstep.cascade.unit","MM")
            for shape in shapes: assert writer.AddShape(shape.wrapped)
            writer.ComputeModel(); assert writer.Write(str(path.resolve()),False)
            report["checks"][name] = verify_geometry(path,cases[name])
            fixtures.append({"id":name,"source":digest(path),"sourceUnits":"in" if unit=="INCH" else "mm","expectedBodies":cases[name]})
        (args.directory / "fixtures.json").write_text(json.dumps({"schema":"formcad.iges-fixtures/v1","generator":report["verifier"],"environment":report["environment"],"cases":fixtures},indent=2)+"\n",encoding="utf-8")
    else:
        browser = json.loads(args.browser_report.read_text(encoding="utf-8"))
        assert browser["ok"] is True
        assert {item["id"] for item in browser["exports"]} == set(cases)
        assert len(browser["exports"]) == len(cases)
        for item in browser["exports"]:
            path = args.directory / item["file"]["name"]
            assert digest(path) == item["file"], "Actual IGES export differs from the browser-verified bytes"
            report["checks"][item["id"]] = {"file":digest(path),"nativeGeometry":verify_geometry(path,cases[item["id"]])}
        report["browserReport"] = digest(args.browser_report)
        report["htmlSha256"] = browser["htmlSha256"]
    report["ok"] = True
except Exception:
    report["error"] = traceback.format_exc()
finally:
    args.report.parent.mkdir(parents=True,exist_ok=True)
    args.report.write_text(json.dumps(report,indent=2)+"\n",encoding="utf-8")
    print(json.dumps({"ok":report["ok"],"checks":list(report["checks"]),"error":report.get("error")}))
sys.exit(0 if report["ok"] else 1)
