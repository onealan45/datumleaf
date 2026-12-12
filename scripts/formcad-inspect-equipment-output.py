#!/usr/bin/env python3
"""Read actual equipment CSV/SVG bytes against the observed native projection.

ElementTree, fontTools and MuPDF independently read the actual vector output;
Python csv reads the downloaded BOM. Layout positions are intent; model curves
come from the actual Worker drawing-result, not the SVG's self-description.
"""
import argparse
from collections import Counter, defaultdict
import csv
import hashlib
import importlib.metadata
import io
import json
import math
import re
from pathlib import Path
import sys
import xml.etree.ElementTree as ET

import fitz
from fontTools.pens.recordingPen import RecordingPen
from fontTools.svgLib.path import parse_path
from fontTools.svgLib.path.arc import EllipticalArc

MM_PER_PT = 25.4 / 72
VECTOR_TOLERANCE_MM = 0.003  # The writer rounds paper coordinates to 0.001 pt.


def file_identity(path):
    data = path.read_bytes()
    return {'file': path.name, 'bytes': len(data), 'sha256': hashlib.sha256(data).hexdigest()}


def read_csv(data, expected):
    reader = csv.DictReader(io.StringIO(data.decode('utf-8-sig'), newline=''))
    assert reader.fieldnames and len(set(reader.fieldnames)) == len(reader.fieldnames), 'CSV has missing or duplicate headers'
    assert {'PN', 'Quantity', 'Name'}.issubset(reader.fieldnames), 'CSV is missing engineering columns'
    rows = []
    for row in reader:
        assert None not in row and all(value is not None for value in row.values()), 'CSV row has wrong column count'
        quantity = row['Quantity']
        assert quantity.isascii() and quantity.isdecimal() and int(quantity) > 0, 'CSV quantity is not a positive integer'
        assert row['PN'], 'CSV row has no PN'
        rows.append({'partNumber': row['PN'], 'quantity': int(quantity), 'name': row['Name']})
    assert len({row['partNumber'] for row in rows}) == len(rows), 'CSV duplicates an engineering PN'
    actual_pairs = sorted((row['partNumber'], row['quantity']) for row in rows)
    expected_pairs = sorted((row['partNumber'], row['quantity']) for row in expected)
    assert actual_pairs == expected_pairs, 'Downloaded CSV PN/quantity rows differ from the native equipment oracle'
    names = {row['partNumber']: row.get('name') for row in expected}
    assert all(names[row['partNumber']] in (None, row['name']) for row in rows), 'CSV changed an engineering part name'
    return {'rows': rows, 'rowCount': len(rows), 'includedQuantity': sum(row['quantity'] for row in rows)}


def svg_page(data):
    with fitz.open(stream=data, filetype='svg') as svg:
        return fitz.open(stream=svg.convert_to_pdf(), filetype='pdf')


class RecordedEllipticalArc(EllipticalArc):
    """Keep degenerate arc anchors that a drawing converter may serialize.

    Equal start/end coordinates describe no arc span, not a full ellipse.
    fontTools correctly emits no curve for that case. Recording a zero-length
    segment also preserves its actual position and command multiplicity, so
    the output matcher cannot silently discard the complete native path.
    Zero-radius arcs retain their SVG line-segment meaning. Other arcs use the
    independent fontTools conversion without changing its geometry.
    """
    def __init__(self, current, rx, ry, rotation, large, sweep, end):
        self.degenerate_target = end if current == end or not rx or not ry else None
        if self.degenerate_target is None:
            super().__init__(current, rx, ry, rotation, large, sweep, end)

    def draw(self, pen):
        if self.degenerate_target is not None:
            pen.lineTo((self.degenerate_target.real, self.degenerate_target.imag))
        else:
            super().draw(pen)


def path_primitives(source, matrix):
    """Parse paths with fontTools, independently of the application writer."""
    pen = RecordingPen()
    parse_path(source, pen, arc_class=RecordedEllipticalArc)
    result, position, start = [], None, None

    def point(pair):
        x, y = pair
        return (matrix[0]*x + matrix[2]*y + matrix[4], matrix[1]*x + matrix[3]*y + matrix[5])

    def add(kind, points):
        coordinates = tuple(value for pair in points for value in point(pair))
        reverse = tuple(value for pair in reversed(points) for value in point(pair))
        assert all(math.isfinite(value) for value in coordinates), 'Non-finite SVG coordinate'
        result.append((kind, min(coordinates, reverse)))

    for command, values in pen.value:
        if command == 'moveTo':
            position = start = values[0]
        elif command == 'lineTo':
            assert position is not None
            add('l', [position, values[0]])
            position = values[0]
        elif command == 'curveTo':
            assert position is not None and len(values) == 3
            add('c', [position, *values])
            position = values[-1]
        elif command == 'qCurveTo':
            assert position is not None and len(values) == 2
            control, target = values
            c1 = tuple(a + 2 / 3 * (b - a) for a, b in zip(position, control))
            c2 = tuple(a + 2 / 3 * (b - a) for a, b in zip(target, control))
            add('c', [position, c1, c2, target])
            position = target
        elif command == 'closePath':
            assert position is not None and start is not None
            if position != start:
                add('l', [position, start])
            position = start
        else:
            assert command == 'endPath', 'Uninspected SVG path command: ' + command
    return result


def native_primitives(view):
    x, y = view['placement']
    bx, by, _, _ = view['viewBox']
    scale = view['scale']
    matrix = (scale, 0, 0, scale, x - bx * scale, y - by * scale)
    return [item for path in view['visible'] + view['hidden'] + view.get('tangent', []) for item in path_primitives(path, matrix)]


def serialized_svg_paths(root, paper):
    """Read the delivered absolute SVG paths, including explicit zero-length lines.

    MuPDF discards repeated points while normalizing a path. At small drawing
    scales several native vertices legitimately round to the same 0.001 pt
    paper coordinate. Reading the XML commands preserves their multiplicity;
    it does not excuse a missing command. MuPDF separately checks visible ink.
    """
    number = r'[-+]?(?:\d*\.\d+|\d+\.?\d*)(?:[eE][-+]?\d+)?'
    box = [float(value) for value in root.attrib['viewBox'].split()]
    assert len(box) == 4 and box[2] > 0 and box[3] > 0
    # [a,b,c,d,e,f] maps SVG coordinates to physical sheet millimetres.
    initial = (paper[0] / box[2], 0, 0, paper[1] / box[3],
               -box[0] * paper[0] / box[2], -box[1] * paper[1] / box[3])
    result = []

    def multiply(a, b):
        return (a[0]*b[0]+a[2]*b[1], a[1]*b[0]+a[3]*b[1],
                a[0]*b[2]+a[2]*b[3], a[1]*b[2]+a[3]*b[3],
                a[0]*b[4]+a[2]*b[5]+a[4], a[1]*b[4]+a[3]*b[5]+a[5])

    def walk(node, matrix, visible=True):
        name = node.tag.rsplit('}', 1)[-1]
        if name in ('defs', 'metadata', 'title'):
            return
        visible = visible and node.get('display') != 'none' and node.get('visibility') != 'hidden' and float(node.get('opacity', 1)) > 0
        transform = node.get('transform', '')
        consumed = 0
        for match in re.finditer(r'(translate|scale|matrix)\s*\(([^)]*)\)', transform):
            assert not transform[consumed:match.start()].strip(' ,'), 'Uninspected SVG transform'
            values = [float(value) for value in re.findall(number, match[2])]
            if match[1] == 'translate' and len(values) in (1, 2):
                local = (1, 0, 0, 1, values[0], values[1] if len(values) == 2 else 0)
            elif match[1] == 'scale' and len(values) in (1, 2):
                local = (values[0], 0, 0, values[-1], 0, 0)
            else:
                assert match[1] == 'matrix' and len(values) == 6, 'Uninspected SVG transform'
                local = tuple(values)
            matrix = multiply(matrix, local)
            consumed = match.end()
        assert not transform[consumed:].strip(' ,'), 'Uninspected SVG transform'
        if name == 'path' and visible and node.get('stroke', 'none') != 'none' and float(node.get('stroke-opacity', 1)) > 0:
            stroke = node.get('stroke', '').lower().replace(' ', '')
            rgb = re.fullmatch(r'rgb\(([\d.]+),([\d.]+),([\d.]+)\)', stroke)
            if stroke in ('white', '#fff', '#ffffff') or rgb and all(float(value) >= 252.45 for value in rgb.groups()):
                return
            assert float(node.get('stroke-width', 1)) > 0, 'Invisible SVG stroke'
            items = path_primitives(node.get('d', ''), matrix)
            if items:
                result.append(tuple(items))
        for child in node:
            walk(child, matrix, visible)

    walk(root, initial)
    return result


def bounds(items):
    points = [coordinates[index:index + 2] for _, coordinates in items for index in range(0, len(coordinates), 2)]
    assert points, 'Projection has no independently parsed geometry'
    return [min(point[0] for point in points), min(point[1] for point in points),
            max(point[0] for point in points), max(point[1] for point in points)]


def serialized_svg_primitives(root, paper):
    return [item for path in serialized_svg_paths(root, paper) for item in path]


CURVE_FLATNESS_MM = VECTOR_TOLERANCE_MM / 12
POLYLINE_TOLERANCE_MM = VECTOR_TOLERANCE_MM - 2 * CURVE_FLATNESS_MM


def distance_squared(point, segment):
    ax, ay, bx, by = segment
    dx, dy = bx - ax, by - ay
    length_squared = dx * dx + dy * dy
    t = max(0, min(1, ((point[0] - ax) * dx + (point[1] - ay) * dy) / length_squared)) if length_squared else 0
    return (point[0] - ax - t * dx) ** 2 + (point[1] - ay - t * dy) ** 2


def flatten_cubic(points, result, depth=0):
    a, b, c, d = points
    chord = (*a, *d)
    # The Bezier convex hull bounds distance to its chord. Both curve
    # approximations reserve this error inside the total paper tolerance.
    if max(distance_squared(b, chord), distance_squared(c, chord)) <= CURVE_FLATNESS_MM ** 2:
        result.append(chord)
        return
    assert depth < 24, 'Curve cannot be independently bounded at the paper tolerance'
    midpoint = lambda p, q: ((p[0] + q[0]) / 2, (p[1] + q[1]) / 2)
    ab, bc, cd = midpoint(a, b), midpoint(b, c), midpoint(c, d)
    abc, bcd = midpoint(ab, bc), midpoint(bc, cd)
    middle = midpoint(abc, bcd)
    flatten_cubic((a, ab, abc, middle), result, depth + 1)
    flatten_cubic((middle, bcd, cd, d), result, depth + 1)


def path_geometry(items):
    segments = []
    for kind, values in items:
        if kind == 'l':
            segments.append(values)
        else:
            assert kind == 'c'
            flatten_cubic(tuple(values[index:index + 2] for index in range(0, 8, 2)), segments)
    assert segments, 'Empty native or delivered model path'
    xs = [value for segment in segments for value in (segment[0], segment[2])]
    ys = [value for segment in segments for value in (segment[1], segment[3])]
    return {'segments': segments, 'bounds': (min(xs), min(ys), max(xs), max(ys))}


def zero_extent_path(items):
    """A retained point path still has a position and consumes one output path."""
    x, y = items[0][1][:2]
    return all(values[index] == x and values[index + 1] == y
        for _, values in items for index in range(0, len(values), 2))


def segment_covered(segment, others, depth=0):
    a, b = segment[:2], segment[2:]
    tolerance_squared = POLYLINE_TOLERANCE_MM ** 2
    # A tolerance capsule around one line is convex. Containment of both
    # endpoints therefore proves coverage of the whole source segment.
    if any(distance_squared(a, other) <= tolerance_squared and distance_squared(b, other) <= tolerance_squared for other in others):
        return True
    middle = ((a[0] + b[0]) / 2, (a[1] + b[1]) / 2)
    distance = math.sqrt(min(distance_squared(middle, other) for other in others))
    if distance > POLYLINE_TOLERANCE_MM:
        return False
    if distance + math.dist(a, b) / 2 <= POLYLINE_TOLERANCE_MM:
        return True
    if depth >= 24:
        return False
    return segment_covered((*a, *middle), others, depth + 1) and segment_covered((*middle, *b), others, depth + 1)


def same_geometry(expected_items, actual_items, expected, actual):
    if any(abs(a - b) > VECTOR_TOLERANCE_MM for a, b in zip(expected['bounds'], actual['bounds'])):
        return False
    # Identical segmentations can prove the bound directly through Bezier
    # control-point convexity. Different arc subdivisions use full bidirectional
    # curve coverage, not an equal segment-count assumption.
    if len(expected_items) == len(actual_items) and all(a[0] == b[0]
        and all(abs(x-y) <= POLYLINE_TOLERANCE_MM / math.sqrt(2) for x, y in zip(a[1], b[1]))
        for a, b in zip(expected_items, actual_items)):
        return True
    return all(segment_covered(segment, actual['segments']) for segment in expected['segments']) and all(
        segment_covered(segment, expected['segments']) for segment in actual['segments'])


class PathMatcher:
    """Multiplicity-aware actual path matching with independent curve coverage."""
    def __init__(self, actual):
        self.remaining = Counter(actual)
        self.geometry = {item: path_geometry(item) for item in self.remaining}
        self.buckets, self.owners = defaultdict(list), defaultdict(list)
        self.candidates, self.assignment = [], {}
        for item, geometry in self.geometry.items():
            x, y = geometry['bounds'][:2]
            self.buckets[(math.floor(x / VECTOR_TOLERANCE_MM), math.floor(y / VECTOR_TOLERANCE_MM))].append(item)

    def place(self, index, item):
        old = self.assignment.get(index)
        if old is not None:
            self.owners[old].remove(index)
            self.remaining[old] += 1
        self.assignment[index] = item
        self.owners[item].append(index)
        self.remaining[item] -= 1

    def augment(self, index, visited):
        for item in self.candidates[index]:
            if item not in visited and self.remaining[item] > 0:
                self.place(index, item)
                return True
        for item in self.candidates[index]:
            if item in visited:
                continue
            visited.add(item)
            for owner in list(self.owners[item]):
                if self.augment(owner, visited):
                    self.place(index, item)
                    return True
        return False

    def add(self, items):
        expected = path_geometry(items)
        x, y = [math.floor(value / VECTOR_TOLERANCE_MM) for value in expected['bounds'][:2]]
        candidates = [item for dx in (-1, 0, 1) for dy in (-1, 0, 1)
            for item in self.buckets[(x + dx, y + dy)]
            if same_geometry(items, item, expected, self.geometry[item])]
        self.candidates.append(sorted(candidates, key=lambda item: sum((a-b)**2 for a,b in zip(expected['bounds'], self.geometry[item]['bounds']))))
        index = len(self.candidates) - 1
        return self.assignment[index] if self.augment(index, set()) else None


def reference_svg(view, paper, visible_only=False):
    root = ET.Element('svg', {'xmlns': 'http://www.w3.org/2000/svg', 'width': str(paper[0]) + 'mm',
        'height': str(paper[1]) + 'mm', 'viewBox': f'0 0 {paper[0]} {paper[1]}'})
    placement, box, scale = view['placement'], view['viewBox'], view['scale']
    assert len(box) == 4 and all(math.isfinite(value) for value in box) and min(box[2:]) > 0
    assert math.isfinite(scale) and scale > 0
    group = ET.SubElement(root, 'g', {'transform': f'translate({placement[0] - box[0] * scale} {placement[1] - box[1] * scale}) scale({scale})'})
    paths = view['visible'] if visible_only else view['visible'] + view['hidden'] + view.get('tangent', [])
    assert view['visible'] and paths, 'Native projection has no visible model paths'
    for path in paths:
        ET.SubElement(group, 'path', {'d': path, 'fill': 'none', 'stroke': '#000', 'stroke-width': str(0.12 / scale)})
    return ET.tostring(root, encoding='utf-8')


def raster(page):
    pixmap = page.get_pixmap(matrix=fitz.Matrix(2, 2), colorspace=fitz.csGRAY, alpha=False)
    return bytearray(value < 192 for value in pixmap.samples), pixmap.width, pixmap.height


def missing_ink(expected, actual, width, height):
    count = expected.count(1)
    assert count > 0, 'Native view renders no ink'
    stride = width + 2
    padded = bytearray(stride * (height + 2))
    for y in range(height):
        padded[(y + 1) * stride + 1:(y + 1) * stride + 1 + width] = actual[y * width:(y + 1) * width]
    offsets = [-stride - 1, -stride, -stride + 1, -1, 0, 1, stride - 1, stride, stride + 1]
    missing = 0
    for index, value in enumerate(expected):
        if value:
            y, x = divmod(index, width)
            center = (y + 1) * stride + x + 1
            missing += not any(padded[center + offset] for offset in offsets)
    return missing / count, count


def inspect_svg(data, projection):
    root = ET.fromstring(data)
    assert root.tag == '{http://www.w3.org/2000/svg}svg', 'Expected an actual standalone SVG'
    for node in root.iter():
        assert node.tag.rsplit('}', 1)[-1] not in ('script', 'image', 'foreignObject', 'style'), 'Active/external SVG content'
        assert not any(key.lower().startswith('on') for key in node.attrib), 'SVG event handler'
        assert not any(key in node.attrib for key in ('style', 'clip-path', 'mask', 'filter')), 'Uninspected styling or clipping in a standard equipment view'
    assert sorted(view['view'] for view in projection['views']) == ['front', 'iso', 'right', 'top'], 'Four native views are required'
    metadata = root.find('{http://www.w3.org/2000/svg}metadata[@id="datumleaf-drawing-sheet"]')
    sheet_manifest = json.loads(metadata.text) if metadata is not None else None
    sheet_text = '\n'.join(node.text or '' for node in root.iter() if node.tag.rsplit('}', 1)[-1] in ('title', 'text'))
    assert len(sheet_text) <= 100_000, 'Unbounded drawing text'
    paper = projection['paperMm']
    assert paper == [420, 297], 'Equipment fixture requires the actual A3 landscape sheet'
    with svg_page(data) as document:
        assert len(document) == 1
        page = document[0]
        size = [page.rect.width * MM_PER_PT, page.rect.height * MM_PER_PT]
        assert all(abs(a - b) < 0.002 for a, b in zip(size, paper)), 'Wrong physical SVG dimensions'
        matcher = PathMatcher(serialized_svg_paths(root, paper))
        actual_ink, width, height = raster(page)
        observations = []
        for view in projection['views']:
            x, y = view['placement']
            bx, by, _, _ = view['viewBox']
            scale = view['scale']
            matrix = (scale, 0, 0, scale, x - bx * scale, y - by * scale)
            expected_paths = [tuple(path_primitives(path, matrix)) for path in view['visible'] + view['hidden'] + view.get('tangent', [])]
            expected_bounds = bounds([item for path in expected_paths for item in path])
            assert min(expected_bounds[:2]) >= 0 and expected_bounds[2] <= paper[0] and expected_bounds[3] <= paper[1], 'Native model does not fit within the physical sheet'
            matched = []
            for items in expected_paths:
                found = matcher.add(items)
                assert found is not None, f'SVG lost or displaced a native {view["view"]} path at {path_geometry(items)["bounds"]}'
                matched.append(found)
            actual_bounds = bounds([item for path in matched for item in path])
            assert all(abs(a - b) <= VECTOR_TOLERANCE_MM for a, b in zip(expected_bounds, actual_bounds)), 'Wrong actual view bounds'
            with svg_page(reference_svg(view, paper, visible_only=True)) as reference:
                ink, reference_width, reference_height = raster(reference[0])
            assert (width, height) == (reference_width, reference_height)
            missing, pixels = missing_ink(ink, actual_ink, width, height)
            assert missing < 0.01, f'SVG {view["view"]} model paths exist but are not visibly rendered: {missing}'
            observations.append({'view': view['view'], 'nativePathCount': len(view['visible']) + len(view['hidden']) + len(view.get('tangent', [])),
                'expectedPathCount': len(expected_paths), 'matchedPathCount': len(matched),
                'nativeZeroExtentPathCount': sum(map(zero_extent_path, expected_paths)),
                'serializedZeroExtentPathCount': sum(map(zero_extent_path, matched)),
                'nativePrimitiveCount': sum(map(len, expected_paths)), 'serializedPrimitiveCount': sum(map(len, matched)),
                'nativeBoundsMm': expected_bounds, 'actualBoundsMm': actual_bounds,
                'nativeVisibleInkPixels': pixels, 'missingVisibleInkFraction': missing})
        return {'paperMm': size, 'vectorToleranceMm': VECTOR_TOLERANCE_MM, 'curveFlatnessBoundMm': CURVE_FLATNESS_MM, 'views': observations,
            'sheetManifest': sheet_manifest, 'sheetText': sheet_text,
            'renderedInkPixels': actual_ink.count(1), 'renderedInkSha256': hashlib.sha256(actual_ink).hexdigest()}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ('svg', 'csv', 'native', 'projection', 'report'):
        parser.add_argument('--' + name, type=Path, required=True)
    args = parser.parse_args()
    report = {'schema': 'datumleaf.equipment-output-inspection/v1', 'ok': False,
        'verifier': {'path': 'scripts/formcad-inspect-equipment-output.py', 'sha256': hashlib.sha256(Path(__file__).read_bytes()).hexdigest()},
        'engines': {'XML': 'Python ElementTree', 'CSV': 'Python csv', 'PyMuPDF': importlib.metadata.version('PyMuPDF'), 'fontTools': importlib.metadata.version('fontTools')}}
    try:
        for name in ('svg', 'csv', 'native', 'projection'):
            report[name] = file_identity(getattr(args, name))
        projection = json.loads(args.projection.read_text(encoding='utf-8'))
        assert projection['schema'] == 'datumleaf.equipment-native-projection/v1'
        native = json.loads(args.native.read_text(encoding='utf-8'))
        assert projection['native'] == report['native'], 'Wrong observed native response bytes'
        assert native['kind'] == 'drawing-result' and native['errors'] == []
        assert native['projectId'] == projection['projectId'] and native['revision'] == projection['revision']
        assert native['manifest']['hlrPerformance'] == projection['scope']
        source_views = {view['view']: view for view in native['views']}
        for view in projection['views']:
            source = source_views[view['view']]
            assert source['viewBox'] == view['viewBox']
            prefix = '' if projection['tangentEdges'] == 'visible' else 'regular'
            assert view['visible'] == source['visible' if not prefix else 'regularVisible']
            assert view['hidden'] == source['hidden' if not prefix else 'regularHidden']
            assert view['tangent'] == (source['tangentHidden'] + source['tangentVisible'] if projection['tangentEdges'] == 'phantom' else [])
        report['csvRows'] = read_csv(args.csv.read_bytes(), projection['expectedBom'])
        report['drawing'] = inspect_svg(args.svg.read_bytes(), projection)
        report['ok'] = True
    except Exception as error:
        report['failure'] = str(error)
    args.report.parent.mkdir(parents=True, exist_ok=True)
    args.report.write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    print(json.dumps({'ok': report['ok'], 'report': str(args.report), 'failure': report.get('failure')}, ensure_ascii=False))
    return 0 if report['ok'] else 1


if __name__ == '__main__':
    sys.exit(main())
