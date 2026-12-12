#!/usr/bin/env python3
"""Prepare isolated IGES candidates or independently read their actual exports."""
from __future__ import annotations

import argparse
import hashlib
import json
import math
import platform
import shutil
import sys
import traceback
from datetime import datetime, timezone
from pathlib import Path

import cadquery as cq
import OCP
from OCP.BRepAdaptor import BRepAdaptor_Surface
from OCP.GeomAbs import GeomAbs_Cylinder
from OCP.IGESControl import IGESControl_Reader, IGESControl_Writer
from OCP.IFSelect import IFSelect_RetDone
from OCP.Interface import Interface_Static
from OCP.Quantity import Quantity_Color, Quantity_TOC_RGB
from OCP.STEPCAFControl import STEPCAFControl_Reader, STEPCAFControl_Writer
from OCP.STEPControl import STEPControl_AsIs
from OCP.TCollection import TCollection_ExtendedString
from OCP.TColStd import TColStd_SequenceOfAsciiString
from OCP.TDataStd import TDataStd_Name
from OCP.TDF import TDF_LabelSequence
from OCP.TDocStd import TDocStd_Document
from OCP.XCAFDoc import XCAFDoc_DocumentTool, XCAFDoc_ShapeTool, XCAFDoc_ColorTool, XCAFDoc_ColorSurf

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
IMAGE = "donalffons/opencascade.js@sha256:3069f4c2e3ab62bb82d81843bad2c0f8552ee92373208f8f655ef9bf71c0524d"
ADDED = ["IGESControl_Reader", "IGESControl_Writer", "BRepOffset_Error"]
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("stage", choices=["prepare", "readback"])
parser.add_argument("--out", type=Path, default=ROOT / "reports/occt-candidate")
args = parser.parse_args()
out = args.out.resolve()
out.mkdir(parents=True, exist_ok=True)


def digest(path):
    data = Path(path).read_bytes()
    return {"name": Path(path).name, "bytes": len(data), "sha256": hashlib.sha256(data).hexdigest()}


def save(name, value):
    (out / name).write_text(json.dumps(value, indent=2) + "\n", encoding="utf-8")


def prepare_pinned_source_inputs():
    # The candidate remains rebuildable after its core is integrated. The separate
    # original-byte comparison still checks the historical vendor without changes.
    provenance = json.loads((HERE.parent / "provenance.json").read_text(encoding="utf-8"))
    assert provenance["image"]["reference"] == IMAGE
    checked = {}
    for name, expected in provenance["recipeInputs"].items():
        actual = digest(HERE.parent / name)
        assert actual["sha256"] == expected["sha256"] and actual["bytes"] == expected["bytes"], "Pinned source input changed: " + name
        checked[name] = actual
    manifest, config = digest(HERE.parent / "image-manifest.json"), digest(HERE.parent / "image-config.json")
    assert "sha256:" + manifest["sha256"] == IMAGE.split("@")[1]
    assert config["sha256"] == provenance["image"]["configSha256"]
    for name in ["custom_build_single.yml", "Dockerfile.upstream", "provenance.json",
                 "LICENSE-opencascadejs.txt", "LICENSE-replicad-opencascadejs.txt"]:
        shutil.copyfile(HERE.parent / name, out / name)
    save("input-check.json", {"schema": "datumleaf.occt-candidate-source-check/v1", "ok": True,
                              "image": IMAGE, "inputs": checked, "imageManifest": manifest, "imageConfig": config,
                              "currentApplicationVendorCompared": False})


def near(actual, expected, label, tolerance=1e-4):
    if not math.isfinite(actual) or abs(actual - expected) > tolerance:
        raise AssertionError(f"{label}: {actual} differs from analytic {expected}")


def inspect(shape):
    bounds = shape.BoundingBox()
    cylinders = []
    for face in shape.Faces():
        surface = BRepAdaptor_Surface(face.wrapped, True)
        if surface.GetType() == GeomAbs_Cylinder:
            cylinder = surface.Cylinder()
            point = cylinder.Axis().Location()
            cylinders.append({"radius": cylinder.Radius(), "xy": [point.X(), point.Y()]})
    return {"valid": shape.isValid(), "solidCount": len(shape.Solids()), "faceCount": len(shape.Faces()),
            "volumeMm3": shape.Volume() if shape.Solids() else None, "areaMm2": shape.Area(),
            "boundsMm": [[bounds.xmin, bounds.ymin, bounds.zmin], [bounds.xmax, bounds.ymax, bounds.zmax]],
            "cylinders": sorted(cylinders, key=lambda entry: entry["xy"])}


def assert_geometry(actual, expected, label):
    assert actual["valid"], f"{label}: invalid native B-rep"
    assert actual["solidCount"] == expected["solidCount"], f"{label}: wrong solid count"
    if expected["solidCount"]:
        near(actual["volumeMm3"], expected["volumeMm3"], label + " volume")
    else:
        assert actual["faceCount"] == 1, f"{label}: the open face became multiple faces"
        near(actual["areaMm2"], expected["areaMm2"], label + " area")
    for aa, bb in zip(actual["boundsMm"], expected["boundsMm"], strict=True):
        for a, b in zip(aa, bb, strict=True):
            near(a, b, label + " bounds", 1e-5)
    assert len(actual["cylinders"]) == len(expected["cylinders"]), f"{label}: wrong analytic cylinder count"
    for cylinder in expected["cylinders"]:
        matches = [c for c in actual["cylinders"] if all(abs(a-b) < 1e-5 for a, b in zip(c["xy"], cylinder["xy"], strict=True))]
        assert len(matches) == 1, f"{label}: ambiguous analytic cylinder"
        near(matches[0]["radius"], cylinder["radius"], label + " radius", 1e-6)


def read_iges(path):
    reader = IGESControl_Reader()
    assert Interface_Static.SetCVal_s("xstep.cascade.unit", "MM")
    reader.SetReadVisible(False)
    assert reader.ReadFile(str(path)) == IFSelect_RetDone, f"Native IGES reader rejected {path.name}"
    assert reader.TransferRoots() > 0, f"Native IGES reader transferred no roots for {path.name}"
    shape = reader.OneShape()
    assert not shape.IsNull(), f"Native IGES reader produced a null shape for {path.name}"
    return cq.Shape.cast(shape)


def native_step_fixture(shape, expected):
    name, rgb = "Native plate 原生板", [0.2, 0.6, 0.9]
    document = TDocStd_Document(TCollection_ExtendedString("XmlOcaf"))
    shapes = XCAFDoc_DocumentTool.ShapeTool_s(document.Main())
    colors = XCAFDoc_DocumentTool.ColorTool_s(document.Main())
    XCAFDoc_DocumentTool.SetLengthUnit_s(document, 0.001)
    label = shapes.AddShape(shape.wrapped, False, False)
    TDataStd_Name.Set_s(label, TCollection_ExtendedString(name, True))
    colors.SetColor(label, Quantity_Color(*rgb, Quantity_TOC_RGB), XCAFDoc_ColorSurf)
    writer = STEPCAFControl_Writer()
    writer.SetNameMode(True); writer.SetColorMode(True)
    writer.Writer().Model().SetLocalLengthUnit(1.0)
    writer.Writer().Model().SetWriteLengthUnit(1.0)
    assert writer.Transfer(document, STEPControl_AsIs)
    path = out / "native-named-plate.step"
    assert writer.Write(str(path)) == IFSelect_RetDone
    reopened = TDocStd_Document(TCollection_ExtendedString("XmlOcaf"))
    reader = STEPCAFControl_Reader()
    reader.SetNameMode(True); reader.SetColorMode(True)
    assert reader.ReadFile(str(path)) == IFSelect_RetDone
    lengths, angles, solid_angles = [TColStd_SequenceOfAsciiString() for _ in range(3)]
    reader.ChangeReader().FileUnits(lengths, angles, solid_angles)
    source_length_units = [lengths.Value(index).ToCString() for index in range(1, lengths.Length()+1)]
    assert source_length_units == ["millimetre"]
    reader.ChangeReader().SetSystemLengthUnit(1.0)
    assert reader.Transfer(reopened)
    roots = TDF_LabelSequence()
    XCAFDoc_DocumentTool.ShapeTool_s(reopened.Main()).GetFreeShapes(roots)
    assert roots.Length() == 1
    root = roots.Value(1)
    attribute = TDataStd_Name()
    assert root.FindAttribute(TDataStd_Name.GetID_s(), attribute)
    assert attribute.Get().ToExtString() == name
    color = Quantity_Color()
    assert XCAFDoc_ColorTool.GetColor_s(root, XCAFDoc_ColorSurf, color)
    actual_rgb = [color.Red(), color.Green(), color.Blue()]
    for actual, target in zip(actual_rgb, rgb):
        near(actual, target, "native STEP colour", 1e-7)
    actual_geometry = inspect(cq.Shape.cast(XCAFDoc_ShapeTool.GetShape_s(root)))
    assert_geometry(actual_geometry, expected, "native named STEP fixture")
    return {"source": digest(path), "name": name, "rgbLinear": rgb, "sourceLengthUnits": source_length_units, "expected": expected,
            "nativeSelfCheck": {"name": name, "rgbLinear": actual_rgb, "geometry": actual_geometry}}


report = {"schema": "datumleaf.occt-candidate-native/v1", "stage": args.stage, "ok": False,
          "startedAt": datetime.now(timezone.utc).isoformat(), "verifier": digest(__file__),
          "environment": {"python": sys.version, "platform": platform.platform(),
                          "cadquery": cq.__version__, "nativeOCP": OCP.__version__},
          "applicationIntegrated": False, "vendorReplaced": False,
          "limitations": ["Independent native OCP 7.8 and WASM OCCT 7.6 runtimes share the OCCT family; this is not different-vendor certification.",
                          "These bounded solid, open-face and unit cases do not certify general IGES assemblies, names, colours, PMI or application/UI integration."],
          "checks": {}}
try:
    if args.stage == "prepare":
        assert not (out / "replicad_iges_candidate.wasm").exists(), "Refusing to reuse an old candidate output directory"
        original = (HERE.parent / "custom_build_single.yml").read_text(encoding="utf-8")
        cpp = "\n".join((HERE / name).read_text(encoding="utf-8") for name in ["face-offset-bindings.cpp", "stepcaf-bindings.cpp"])
        expected = original.replace("name: replicad_single.js", "name: replicad_iges_candidate.js", 1)
        expected = expected.replace("  emccFlags:\n", "".join(f"  - symbol: {name}\n" for name in ADDED) + "  emccFlags:\n", 1)
        expected = expected.replace("additionalCppCode: |\n", "  additionalBindCode: |\n" + "".join(("    " + line if line else "") + "\n" for line in cpp.splitlines()) + "additionalCppCode: |\n", 1)
        actual = (HERE / "custom_build_iges.yml").read_text(encoding="utf-8")
        assert actual == expected, "Candidate must preserve every original binding, flag and C++ wrapper, with only the documented additions"
        prepare_pinned_source_inputs()
        for path in HERE.iterdir():
            if path.is_file():
                shutil.copy2(path, out / path.name)
        plate = cq.Workplane("XY").box(100, 60, 8, centered=(True, True, False))
        plate = plate.faces(">Z").workplane().pushPoints([(-40,-20), (-40,20), (40,-20), (40,20)]).hole(6)
        boss = cq.Workplane("XY").workplane(offset=8).rect(20,16).extrude(4)
        solid = plate.union(boss).val()
        face = cq.Face.makeFromWires(cq.Workplane("XY").rect(20,10).val())
        solid_expected = {"solidCount": 1, "volumeMm3": 100*60*8 - 4*math.pi*3**2*8 + 20*16*4,
                          "boundsMm": [[-50,-30,0], [50,30,12]],
                          "cylinders": [{"xy":[x,y], "radius":3} for x,y in [(-40,-20),(-40,20),(40,-20),(40,20)]]}
        face_expected = {"solidCount": 0, "areaMm2": 200, "boundsMm": [[-10,-5,0],[10,5,0]], "cylinders": []}
        cases = []
        for name, unit, shape, geometry in [("solid-mm", "MM", solid, solid_expected), ("solid-inch", "INCH", solid, solid_expected), ("open-face-mm", "MM", face, face_expected)]:
            path = out / (name + ".igs")
            writer = IGESControl_Writer(unit, 1)
            assert Interface_Static.SetCVal_s("xstep.cascade.unit", "MM")
            assert writer.AddShape(shape.wrapped)
            writer.ComputeModel()
            assert writer.Write(str(path), False)
            actual = inspect(read_iges(path))
            assert_geometry(actual, geometry, name + " native fixture self-check")
            cases.append({"id": name, "source": digest(path), "declaredUnit": unit, "expected": geometry, "nativeSelfCheck": actual})
        (out / "invalid.igs").write_text("This is not an IGES model.\n", encoding="ascii")
        native_step = native_step_fixture(solid, solid_expected)
        save("candidate-inputs.json", {"schema": "datumleaf.occt-candidate-inputs/v1", "image": IMAGE,
                                      "mode": "pinned-image-relink", "occtRecompiledFromSource": False,
                                      "config": digest(HERE / "custom_build_iges.yml"),
                                      "manualBindings": [digest(HERE / name) for name in ["face-offset-bindings.cpp", "stepcaf-bindings.cpp"]],
                                      "addedGeneratedBindings": ADDED,
                                      "addedManualBindings": ["BRepOffset_MakeOffset", "STEPCAFControl_Reader", "TDF_LabelSequence", "datumleafLabelName"],
                                      "nativeStep": native_step, "cases": cases, "invalid": digest(out / "invalid.igs")})
        report["checks"]["originalSelectionPreserved"] = True
        report["checks"]["nativeFixtures"] = cases
        report["checks"]["nativeNamedStep"] = native_step
    else:
        inputs = json.loads((out / "candidate-inputs.json").read_text())
        wasm_report = json.loads((out / "wasm-report.json").read_text())
        assert wasm_report["ok"] is True, "Candidate WASM checks have not passed"
        assert wasm_report["config"] == digest(out / "custom_build_iges.yml") == inputs["config"]
        for key in ["glue", "wasm"]:
            actual = digest(out / wasm_report[key]["name"])
            assert actual == wasm_report[key], f"Candidate {key} changed after its WASM test"
            report[key] = actual
        image = json.loads((out / "image-inspect.json").read_text())[0]
        assert IMAGE in image["RepoDigests"] and image["Architecture"] == "amd64" and image["Os"] == "linux"
        report["image"] = {"reference": IMAGE, "id": image["Id"], "platform": "linux/amd64"}
        expected_by_id = {item["id"]: item["expected"] for item in inputs["cases"]}
        radius_expected = json.loads(json.dumps(expected_by_id["solid-mm"]))
        radius_expected["volumeMm3"] -= math.pi * (4**2 - 3**2) * 8
        next(c for c in radius_expected["cylinders"] if c["xy"] == [40,20])["radius"] = 4
        expected_by_id["direct-radius"] = radius_expected
        assert {item["id"] for item in wasm_report["exports"]} == set(expected_by_id), "Wrong candidate export case set"
        assert len(wasm_report["exports"]) == len(expected_by_id), "Duplicate candidate export cases"
        for item in wasm_report["exports"]:
            assert item["expected"] == expected_by_id[item["id"]], "WASM report changed the independent analytic oracle"
            path = out / item["file"]["name"]
            assert digest(path) == item["file"], "Candidate export changed before native readback"
            actual = inspect(read_iges(path))
            assert_geometry(actual, item["expected"], item["id"])
            report["checks"][item["id"]] = {"file": digest(path), "expected": item["expected"], "nativeGeometry": actual}
        assert len(report["checks"]) == len(inputs["cases"]) + 1, "Every IGES round trip and face-offset export must receive native readback"
        report["wasmReport"] = digest(out / "wasm-report.json")
        report["sourceArchive"] = digest(out / "occt-source-inputs.tar.gz")
    report["ok"] = True
except Exception:
    report["error"] = traceback.format_exc()
finally:
    save("native-" + args.stage + ".json", report)
    print(json.dumps({"stage": args.stage, "ok": report["ok"], "checks": list(report["checks"]), "error": report.get("error")}))
sys.exit(0 if report["ok"] else 1)
