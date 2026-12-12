#!/usr/bin/env python3
"""Read exported SVG independently with XML and MuPDF, including actual geometry."""
import argparse
import hashlib
import importlib.metadata
import json
from pathlib import Path
import re
import sys
import xml.etree.ElementTree as ET

import fitz

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--svg', type=Path, required=True)
parser.add_argument('--report', type=Path, required=True)
parser.add_argument('--expect-text', action='append', default=[])
parser.add_argument('--expected-mm-segment', type=float)
parser.add_argument('--paper-mm', type=float, nargs=2, required=True)
parser.add_argument('--compare-pdf', type=Path)
parser.add_argument('--pdf-page', type=int, default=1)
parser.add_argument('--require-clip', action='store_true')
parser.add_argument('--rendered-png', type=Path)
args = parser.parse_args()
payload = args.svg.read_bytes()
report = {'schema': 'datumleaf.drawing-svg-inspection/v1', 'ok': False,
          'engine': 'PyMuPDF', 'version': importlib.metadata.version('PyMuPDF'),
          'svg': {'path': str(args.svg.resolve()), 'sha256': hashlib.sha256(payload).hexdigest()},
          'expectedText': args.expect_text}


def ink(page):
    pixmap = page.get_pixmap(matrix=fitz.Matrix(1, 1), colorspace=fitz.csGRAY, alpha=False)
    return bytearray(value < 192 for value in pixmap.samples), pixmap.width, pixmap.height


def missing_ink(source, target, width, height):
    # One 72-dpi pixel allows only antialiasing/float serialization differences.
    stride = width + 2
    padded = bytearray(stride * (height + 2))
    for y in range(height):
        padded[(y + 1) * stride + 1:(y + 1) * stride + 1 + width] = target[y * width:(y + 1) * width]
    offsets = [-stride - 1, -stride, -stride + 1, -1, 0, 1, stride - 1, stride, stride + 1]
    missing = 0
    for index, value in enumerate(source):
        if value:
            y, x = divmod(index, width)
            center = (y + 1) * stride + x + 1
            if not any(padded[center + offset] for offset in offsets):
                missing += 1
    return missing / source.count(1)


try:
    root = ET.fromstring(payload)
    assert root.tag == '{http://www.w3.org/2000/svg}svg', 'Expected a standalone SVG'
    namespace = {'s': 'http://www.w3.org/2000/svg'}
    metadata = root.find("s:metadata[@id='datumleaf-drawing-sheet']", namespace)
    assert metadata is not None and metadata.text, 'Missing source-bound drawing sheet metadata'
    manifest = json.loads(metadata.text)
    assert manifest['schema'] == 'datumleaf.drawing-sheet-svg/v1'
    assert manifest['exactProjectionEvidence']['kind'] == 'occt-hlr-exact'
    report['sheet'] = manifest['sheet']
    for node in root.iter():
        assert node.tag.rsplit('}', 1)[-1] not in ('script', 'image', 'foreignObject', 'style'), 'Unexpected active/external SVG content'
        for key, value in node.attrib.items():
            assert not key.lower().startswith('on'), 'SVG event handlers are forbidden'
            if key.rsplit('}', 1)[-1] == 'href':
                assert value.startswith('#'), 'SVG must not depend on external resources'
            for reference in re.findall(r'url\(([^)]+)\)', value):
                assert reference.startswith('#'), 'External SVG paint or font reference'
    clips = root.findall('.//s:clipPath', namespace)
    report['clipCount'] = len(clips)
    if args.require_clip:
        assert clips, 'Exact section hatching must retain its clipping paths'
        assert any(node.get('clip-rule') == 'evenodd' for clip in clips for node in clip), 'Section contour holes require even-odd clipping'
    source = fitz.open(stream=payload, filetype='svg')
    document = fitz.open(stream=source.convert_to_pdf(), filetype='pdf')
    assert len(document) == 1, 'Each SVG is one complete sheet'
    page = document[0]
    size = [page.rect.width * 25.4 / 72, page.rect.height * 25.4 / 72]
    assert all(abs(actual - expected) < 0.002 for actual, expected in zip(size, args.paper_mm)), f'Wrong physical page size: {size}'
    text = page.get_text('text')
    normalized = ''.join(text.split())
    for expected in args.expect_text:
        assert ''.join(expected.split()) in normalized, f'SVG lost actual rendered text: {expected}'
    lengths = []
    for drawing in page.get_drawings():
        for item in drawing['items']:
            if item[0] == 'l':
                lengths.append((item[1] - item[2]).norm() * 25.4 / 72)
            elif item[0] == 're':
                lengths.extend([item[1].width * 25.4 / 72, item[1].height * 25.4 / 72])
    matches = [] if args.expected_mm_segment is None else [length for length in lengths if abs(length - args.expected_mm_segment) < 0.02]
    if args.expected_mm_segment is not None:
        assert matches, f'SVG lacks an independently read {args.expected_mm_segment} mm vector segment'
    report.update(sizeMm=size, text=text, vectorLineCount=len(lengths), matchingVectorLengthsMm=matches)
    if args.compare_pdf:
        reference = fitz.open(args.compare_pdf)
        reference_page = reference[args.pdf_page - 1]
        a, width, height = ink(reference_page)
        if args.rendered_png:
            pixmap = fitz.Pixmap(args.rendered_png)
            if pixmap.alpha:
                pixmap = fitz.Pixmap(pixmap, 0)
            pixmap = fitz.Pixmap(fitz.csGRAY, pixmap)
            b, svg_width, svg_height = bytearray(value < 192 for value in pixmap.samples), pixmap.width, pixmap.height
            report['browserRaster'] = {'path': str(args.rendered_png.resolve()), 'sha256': hashlib.sha256(args.rendered_png.read_bytes()).hexdigest()}
        else:
            assert not clips, 'MuPDF SVG ignores clipping; supply an actual browser-rendered PNG for clipped-page comparison'
            b, svg_width, svg_height = ink(page)
        assert (width, height) == (svg_width, svg_height), 'SVG and PDF have different raster extents'
        assert a.count(1) > 100 and b.count(1) > 100, 'Cannot compare empty drawing sheets'
        missing = missing_ink(a, b, width, height)
        extra = missing_ink(b, a, width, height)
        report['pdfComparison'] = {'sha256': hashlib.sha256(args.compare_pdf.read_bytes()).hexdigest(),
                                   'page': args.pdf_page, 'missingInkFraction': missing, 'extraInkFraction': extra,
                                   'referenceInkPixels': a.count(1), 'svgInkPixels': b.count(1)}
        assert missing < 0.01 and extra < 0.01, f'SVG differs from PDF beyond raster tolerance: missing={missing}, extra={extra}'
    report['ok'] = True
except Exception as error:
    report['failure'] = str(error)
finally:
    args.report.parent.mkdir(parents=True, exist_ok=True)
    args.report.write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
print(json.dumps({'ok': report['ok'], 'report': str(args.report.resolve()), 'failure': report.get('failure')}, ensure_ascii=False))
sys.exit(0 if report['ok'] else 1)
