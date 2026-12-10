import argparse
import hashlib
import json
import math
import platform
import re
import sys
import traceback
from pathlib import Path

import cadquery as cq
import OCP
from OCP.IFSelect import IFSelect_RetDone
from OCP.Interface import Interface_Static
from OCP.Quantity import Quantity_Color, Quantity_TOC_sRGB
from OCP.STEPCAFControl import STEPCAFControl_Reader, STEPCAFControl_Writer
from OCP.STEPControl import STEPControl_AsIs
from OCP.TCollection import TCollection_ExtendedString
from OCP.TDataStd import TDataStd_Name
from OCP.TDF import TDF_Label, TDF_LabelSequence
from OCP.TDocStd import TDocStd_Document
from OCP.TopLoc import TopLoc_Location
from OCP.XCAFDoc import XCAFDoc_DocumentTool, XCAFDoc_ShapeTool, XCAFDoc_ColorTool, XCAFDoc_ColorSurf, XCAFDoc_ColorGen
from OCP.gp import gp_Trsf

ROOT = Path(__file__).resolve().parents[1]
parser = argparse.ArgumentParser()
parser.add_argument("stage", choices=["fixtures", "readback"])
parser.add_argument("--directory", type=Path, default=ROOT / "tests/fixtures/step-xcaf")
parser.add_argument("--report", type=Path, default=ROOT / "reports/step-xcaf/native.json")
parser.add_argument("--exports", type=Path)
parser.add_argument("--browser-report", type=Path)
parser.add_argument("--instances", type=int, default=6)
args = parser.parse_args()
assert 6 <= args.instances <= 10000 and args.instances % 2 == 0, "--instances must be an even count from 6 to 10000"


def digest(path):
    data = path.read_bytes()
    return {"name": path.name, "bytes": len(data), "sha256": hashlib.sha256(data).hexdigest()}


def name(label):
    attribute = TDataStd_Name()
    return attribute.Get().ToExtString() if label.FindAttribute(TDataStd_Name.GetID_s(), attribute) else ""


def named(label, value):
    TDataStd_Name.Set_s(label, TCollection_ExtendedString(value, True))
    return label


def entry(label):
    path = []
    while not label.IsNull():
        path.append(str(label.Tag()))
        label = label.Father()
    return ":".join(reversed(path))


def color(label):
    value = Quantity_Color()
    for kind in [XCAFDoc_ColorSurf, XCAFDoc_ColorGen]:
        if XCAFDoc_ColorTool.GetColor_s(label, kind, value):
            return list(value.Values(Quantity_TOC_sRGB))
    return None


def matrix(location):
    transform = location.Transformation()
    return [transform.Value(row + 1, column + 1) if row < 3 else (1 if column == 3 else 0)
            for column in range(4) for row in range(4)]


def placement(translation, axis="z", degrees=0):
    angle = math.radians(degrees)
    c, s = math.cos(angle), math.sin(angle)
    rotation = {"x": [[1, 0, 0], [0, c, -s], [0, s, c]],
                "y": [[c, 0, s], [0, 1, 0], [-s, 0, c]],
                "z": [[c, -s, 0], [s, c, 0], [0, 0, 1]]}[axis]
    transform = gp_Trsf()
    transform.SetValues(*[value for row, offset in zip(rotation, translation) for value in [*row, offset]])
    return TopLoc_Location(transform)


def geometry(shape):
    wrapped = cq.Shape.cast(shape)
    box = wrapped.BoundingBox()
    center = wrapped.Center()
    return {"valid": wrapped.isValid(), "solidCount": len(wrapped.Solids()), "volume": wrapped.Volume(),
            "bounds": [[box.xmin, box.ymin, box.zmin], [box.xmax, box.ymax, box.zmax]],
            "center": [center.x, center.y, center.z]}


def read_graph(path):
    document = TDocStd_Document(TCollection_ExtendedString("XmlOcaf"))
    reader = STEPCAFControl_Reader()
    reader.SetColorMode(True)
    reader.SetNameMode(True)
    assert Interface_Static.SetCVal_s("xstep.cascade.unit", "MM")
    assert reader.ReadFile(str(path.resolve())) == IFSelect_RetDone
    reader.ChangeReader().SetSystemLengthUnit(1)
    assert reader.Transfer(document)
    tool = XCAFDoc_DocumentTool.ShapeTool_s(document.Main())
    roots = TDF_LabelSequence()
    tool.GetFreeShapes(roots)
    definitions, leaves = {}, []

    def definition(label, ancestors=()):
        key = entry(label)
        assert key not in ancestors, "Cyclic native assembly"
        if key in definitions:
            return key
        item = {"id": key, "name": name(label), "color": color(label)}
        definitions[key] = item
        if XCAFDoc_ShapeTool.IsAssembly_s(label):
            children = TDF_LabelSequence()
            assert XCAFDoc_ShapeTool.GetComponents_s(label, children, False)
            item["kind"], item["occurrences"] = "assembly", []
            for index in range(1, children.Length() + 1):
                child = children.Value(index)
                referred = TDF_Label()
                assert XCAFDoc_ShapeTool.GetReferredShape_s(child, referred)
                item["occurrences"].append({"name": name(child), "definition": definition(referred, (*ancestors, key)),
                                            "transform": matrix(XCAFDoc_ShapeTool.GetLocation_s(child)), "color": color(child)})
        else:
            item["kind"] = "part"
            item["geometry"] = geometry(XCAFDoc_ShapeTool.GetShape_s(label))
            assert item["geometry"]["valid"] and item["geometry"]["solidCount"] == 1
        return key

    root_ids = [definition(roots.Value(index)) for index in range(1, roots.Length() + 1)]

    def expand(label, transform, path, inherited=None):
        if XCAFDoc_ShapeTool.IsAssembly_s(label):
            children = TDF_LabelSequence()
            XCAFDoc_ShapeTool.GetComponents_s(label, children, False)
            for index in range(1, children.Length() + 1):
                child = children.Value(index)
                referred = TDF_Label()
                assert XCAFDoc_ShapeTool.GetReferredShape_s(child, referred)
                expand(referred, transform.Multiplied(XCAFDoc_ShapeTool.GetLocation_s(child)), [*path, name(child)], color(child) or inherited)
        else:
            shape = XCAFDoc_ShapeTool.GetShape_s(label).Moved(transform)
            leaves.append({"path": path, "definition": entry(label), "name": name(label),
                           "color": inherited or color(label), "transform": matrix(transform), "geometry": geometry(shape)})

    for index in range(1, roots.Length() + 1):
        expand(roots.Value(index), TopLoc_Location(), [])
    return {"roots": root_ids, "definitions": list(definitions.values()), "leaves": leaves}


def fixture_document(instances=6):
    document = TDocStd_Document(TCollection_ExtendedString("XmlOcaf"))
    shapes = XCAFDoc_DocumentTool.ShapeTool_s(document.Main())
    colors = XCAFDoc_DocumentTool.ColorTool_s(document.Main())
    XCAFDoc_ShapeTool.SetAutoNaming_s(False)
    XCAFDoc_DocumentTool.SetLengthUnit_s(document, 0.001)

    def set_color(label, hex_color):
        rgb = [int(hex_color[index:index + 2], 16) / 255 for index in (1, 3, 5)]
        colors.SetColor(label, Quantity_Color(*rgb, Quantity_TOC_sRGB), XCAFDoc_ColorSurf)

    parts = []
    for part_name, shape, hex_color in [
        ("Red block 紅色塊", cq.Solid.makeBox(10, 20, 30), "#c34e2a"),
        ("Blue bracket 藍支座", cq.Solid.makeBox(8, 12, 16), "#2770c2"),
        ("Green pin 綠插銷", cq.Solid.makeCylinder(3, 25), "#2a995a"),
    ]:
        label = named(shapes.AddShape(shape.wrapped, False, False), part_name)
        set_color(label, hex_color)
        parts.append(label)
    module = named(shapes.NewShape(), "Shared module 共用模組")
    named(shapes.AddComponent(module, parts[1], placement([30, 4, -5], "y", 30)), "bracket occurrence")
    named(shapes.AddComponent(module, parts[0], placement([5, -3, 2], "z", 90)), "block occurrence")
    root = named(shapes.NewShape(), "Native machine 原生機構")
    named(shapes.AddComponent(root, module, placement([100, 0, 0], "z", 30)), "module left")
    named(shapes.AddComponent(root, parts[2], placement([60, 50, -10], "x", 45)), "pin centre")
    named(shapes.AddComponent(root, module, placement([-40, 80, 10], "z", -45)), "module right")
    override = named(shapes.AddComponent(root, parts[0], placement([0, -50, 20], "x", 90)), "block gold override")
    set_color(override, "#e6b83a")
    for index in range((instances - 6) // 2):
        location = placement([400 + 200 * (index % 25), 200 + 200 * (index // 25), 0], "z", (index % 4) * 90)
        named(shapes.AddComponent(root, module, location), "module repeat " + str(index + 1).zfill(4))
    shapes.UpdateAssemblies()
    return document


def check_source(graph, instances=6):
    assert len(graph["roots"]) == 1
    assert len(graph["definitions"]) == 5
    parts = {item["name"]: item for item in graph["definitions"] if item["kind"] == "part"}
    assert set(parts) == {"Red block 紅色塊", "Blue bracket 藍支座", "Green pin 綠插銷"}
    for part_name, volume in [("Red block 紅色塊", 6000), ("Blue bracket 藍支座", 1536), ("Green pin 綠插銷", 225 * math.pi)]:
        assert abs(parts[part_name]["geometry"]["volume"] - volume) < 1e-6
    assert len(graph["leaves"]) == instances
    assert len({item["definition"] for item in graph["leaves"] if item["name"] == "Red block 紅色塊"}) == 1
    assert sum(item["kind"] == "assembly" for item in graph["definitions"]) == 2
    expected_colors = {"Red block 紅色塊": "#c34e2a", "Blue bracket 藍支座": "#2770c2", "Green pin 綠插銷": "#2a995a"}
    for item in graph["leaves"]:
        hex_color = "#e6b83a" if item["path"] == ["block gold override"] else expected_colors[item["name"]]
        rgb = [int(hex_color[index:index + 2], 16) / 255 for index in (1, 3, 5)]
        assert item["color"] is not None and max(abs(a - b) for a, b in zip(item["color"], rgb)) < 1e-6, (item, rgb)


def compare_exports(actual, expected):
    assert sorted((item["name"], item["kind"]) for item in actual["definitions"]) == sorted((item["name"], item["kind"]) for item in expected["definitions"])
    assert len(actual["roots"]) == len(expected["roots"]) == 1
    for wanted in expected["definitions"]:
        if wanted["kind"] != "assembly":
            continue
        item = next(item for item in actual["definitions"] if item["name"] == wanted["name"])
        assert sorted(occ["name"] for occ in item["occurrences"]) == sorted(occ["name"] for occ in wanted["occurrences"])
        assert len({occ["definition"] for occ in item["occurrences"]}) == len({occ["definition"] for occ in wanted["occurrences"]})
    actual_by_path = {tuple(item["path"]): item for item in actual["leaves"]}
    expected_by_path = {tuple(item["path"]): item for item in expected["leaves"]}
    assert actual_by_path.keys() == expected_by_path.keys(), (list(actual_by_path), list(expected_by_path))
    for path, wanted in expected_by_path.items():
        item = actual_by_path[path]
        assert item["name"] == wanted["name"]
        assert item["geometry"]["valid"] and item["geometry"]["solidCount"] == 1
        assert abs(item["geometry"]["volume"] - wanted["geometry"]["volume"]) < 1e-5
        for key in ["bounds", "center"]:
            flatten = lambda values: [entry for vector in values for entry in vector] if key == "bounds" else values
            assert max(abs(a - b) for a, b in zip(flatten(item["geometry"][key]), flatten(wanted["geometry"][key]))) < 1e-5
        assert max(abs(a - b) for a, b in zip(item["color"], wanted["color"])) < 1 / 255 + 1e-6


report = {"schema": "datumleaf.step-xcaf-native/v1", "ok": False, "stage": args.stage, "verifier": digest(Path(__file__)),
          "environment": {"python": sys.version, "platform": platform.platform(), "cadquery": cq.__version__, "nativeOCP": OCP.__version__},
          "checks": {}, "limitations": ["Native OCP is independent of the application worker and uses a newer OCCT build; this is not different-vendor certification."]}
try:
    if args.stage == "fixtures":
        args.directory.mkdir(parents=True, exist_ok=True)
        cases = []
        STEPCAFControl_Writer()
        formats = [("ap214-mm", "AP214IS", "MM"), ("ap242-mm", "AP242DIS", "MM"), ("ap214-inch", "AP214IS", "INCH")] if args.instances == 6 else [("equipment-ap242-mm", "AP242DIS", "MM")]
        for case, schema, unit in formats:
            document = fixture_document(args.instances)
            assert Interface_Static.SetCVal_s("xstep.cascade.unit", "MM")
            assert Interface_Static.SetCVal_s("write.step.schema", schema)
            assert Interface_Static.SetCVal_s("write.step.unit", unit)
            writer = STEPCAFControl_Writer()
            writer.ChangeWriter().Model().SetLocalLengthUnit(1)
            writer.ChangeWriter().Model().SetWriteLengthUnit(25.4 if unit == "INCH" else 1)
            writer.SetColorMode(True)
            writer.SetNameMode(True)
            assert writer.Transfer(document, STEPControl_AsIs)
            path = args.directory / (case + ".step")
            assert writer.Write(str(path.resolve())) == IFSelect_RetDone
            source = path.read_text(encoding="utf-8")
            assert ("AP242_MANAGED_MODEL_BASED_3D_ENGINEERING_MIM_LF" if schema == "AP242DIS" else "AUTOMOTIVE_DESIGN") in source
            counter = [0]

            def distinct_product_id(match):
                counter[0] += 1
                return match.group(1) + "'PN-NATIVE-" + str(counter[0]).zfill(3) + "',"

            source = re.sub(r"(\bPRODUCT\()'(?:''|[^'])*',", distinct_product_id, source)
            assert counter[0] == 5
            path.write_text(source, encoding="utf-8")
            graph = read_graph(path)
            check_source(graph, args.instances)
            cases.append({"id": case, "source": digest(path), "sourceUnits": "in" if unit == "INCH" else "mm", "graph": graph})
            report["checks"][case] = {"source": digest(path), "definitions": 5, "expandedSolids": args.instances, "units": unit}
        (args.directory / "fixtures.json").write_text(json.dumps({"schema": "datumleaf.step-xcaf-fixtures/v1", "generator": report["verifier"], "environment": report["environment"], "cases": cases}, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    else:
        assert args.exports is not None, "--exports DIRECTORY is required"
        fixtures = json.loads((args.directory / "fixtures.json").read_text(encoding="utf-8"))
        browser = json.loads(args.browser_report.read_text(encoding="utf-8")) if args.browser_report else None
        if browser:
            assert browser["ok"] is True
            assert {item["id"] for item in browser["exports"]} == {item["id"] for item in fixtures["cases"]}
            report["browserReport"] = digest(args.browser_report)
            report["htmlSha256"] = browser["htmlSha256"]
        for case in fixtures["cases"]:
            path = args.exports / (case["id"] + ".step")
            if browser:
                assert digest(path) == next(item["file"] for item in browser["exports"] if item["id"] == case["id"])
            actual = read_graph(path)
            compare_exports(actual, case["graph"])
            report["checks"][case["id"]] = {"source": digest(path), "graph": actual}
        for filename, expected, expected_name in [
            ("single-part.step", next(item for item in fixtures["cases"][0]["graph"]["definitions"] if item["name"] == "Red block 紅色塊"), "Red block 紅色塊"),
            ("selected-occurrence.step", next(item for item in fixtures["cases"][0]["graph"]["leaves"] if item["path"] == ["block gold override"]), "block gold override / Red block 紅色塊"),
        ]:
            path = args.exports / filename
            if not browser:
                actual = read_graph(path)
                assert len(actual["definitions"]) == len(actual["leaves"]) == 1
                leaf = actual["leaves"][0]
                assert leaf["name"] == expected_name
                assert leaf["geometry"]["valid"]
                assert abs(leaf["geometry"]["volume"] - expected["geometry"]["volume"]) < 1e-5
                assert max(abs(a - b) for aa, bb in zip(leaf["geometry"]["bounds"], expected["geometry"]["bounds"]) for a, b in zip(aa, bb)) < 1e-5
                assert max(abs(a - b) for a, b in zip(leaf["color"], expected["color"])) < 1 / 255 + 1e-6
                report["checks"][filename] = {"source": digest(path), "leaf": leaf}
    report["ok"] = True
except Exception:
    report["error"] = traceback.format_exc()
finally:
    args.report.parent.mkdir(parents=True, exist_ok=True)
    args.report.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({"ok": report["ok"], "checks": list(report["checks"]), "error": report.get("error")}))
sys.exit(0 if report["ok"] else 1)
