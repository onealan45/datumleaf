#!/usr/bin/env python3
"""Independently parse and render a downloaded sheet with ezdxf and MuPDF."""
import argparse
from collections import Counter
import hashlib
import importlib.metadata
import json
import math
from pathlib import Path
import sys

import ezdxf
from ezdxf.addons.drawing import Frontend, RenderContext, config, layout, pymupdf
from ezdxf.fonts import fonts
from ezdxf.math import BoundingBox2d
import fitz

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--dxf', type=Path, required=True)
parser.add_argument('--report', type=Path, required=True)
parser.add_argument('--expect-text', action='append', default=[])
parser.add_argument('--expected-mm-segment', type=float)
parser.add_argument('--paper-mm', type=float, nargs=2, required=True)
parser.add_argument('--compare-pdf', type=Path)
parser.add_argument('--pdf-page', type=int, default=1)
parser.add_argument('--require-section-hatches', action='store_true')
parser.add_argument('--require-hole-boundaries', action='store_true')
args = parser.parse_args()
payload = args.dxf.read_bytes()
report = {'schema': 'datumleaf.drawing-dxf-inspection/v1', 'ok': False,
          'engines': {'ezdxf': ezdxf.__version__, 'PyMuPDF': importlib.metadata.version('PyMuPDF'),
                      'Pillow': importlib.metadata.version('Pillow')},
          'dxf': {'path': str(args.dxf.resolve()), 'sha256': hashlib.sha256(payload).hexdigest()},
          'expectedText': args.expect_text}


def ink(page):
    pixmap = page.get_pixmap(matrix=fitz.Matrix(1, 1), colorspace=fitz.csGRAY, alpha=False)
    return bytearray(value < 192 for value in pixmap.samples), pixmap.width, pixmap.height


def missing_ink(source, target, width, height):
    stride = width + 2
    padded = bytearray(stride * (height + 2))
    for y in range(height):
        padded[(y + 1) * stride + 1:(y + 1) * stride + 1 + width] = target[y * width:(y + 1) * width]
    offsets = [-stride-1, -stride, -stride+1, -1, 0, 1, stride-1, stride, stride+1]
    missing = 0
    for index, value in enumerate(source):
        if value:
            y, x = divmod(index, width)
            center = (y + 1) * stride + x + 1
            if not any(padded[center + offset] for offset in offsets):
                missing += 1
    return missing / max(1, source.count(1))


def canvas(source, source_width, source_height, width, height):
    target = bytearray(width*height)
    for y in range(source_height):
        target[y*width:y*width+source_width] = source[y*source_width:(y+1)*source_width]
    return target


try:
    args.report.parent.mkdir(parents=True, exist_ok=True)
    document = ezdxf.readfile(args.dxf)
    assert document.dxfversion == 'AC1027', 'Complete sheets require the declared R2013 version'
    assert document.header['$INSUNITS'] == 4, 'Sheet coordinates must use millimetres'
    audit = document.audit()
    report['audit'] = {'errors': [str(item) for item in audit.errors], 'fixes': [str(item) for item in audit.fixes]}
    assert not audit.errors and not audit.fixes, 'The exported DXF required native reader repairs'
    size = list(document.header['$EXTMAX'][:2])
    assert all(abs(actual-expected) < 1e-6 for actual, expected in zip(size, args.paper_mm)), f'Wrong declared paper size: {size}'
    space = document.modelspace()
    assert len(space), 'Drawing has no CAD entities'
    counts = Counter(entity.dxftype() for entity in space)
    # Use the reader's standard Unicode and TEXT escape decoding, not a second
    # implementation of the writer. Native CAD keeps TEXT editable.
    text_entities = list(space.query('TEXT'))
    for entity in text_entities:
        entity.dxf.text = ezdxf.decode_dxf_unicode(entity.dxf.text)
    texts = [entity.plain_text() for entity in text_entities]
    text = '\n'.join(texts)
    normalized = ''.join(text.split())
    for expected in args.expect_text:
        assert ''.join(expected.split()) in normalized, f'DXF lost actual native text: {expected}'
    lengths = []
    for entity in space:
        if entity.dxftype() == 'LINE':
            lengths.append((entity.dxf.end-entity.dxf.start).magnitude)
        elif entity.dxftype() == 'LWPOLYLINE':
            points = list(entity.vertices())
            if entity.closed:
                points.append(points[0])
            lengths.extend(math.dist(a,b) for a,b in zip(points,points[1:]))
        elif entity.dxftype() == 'SPLINE':
            assert entity.dxf.degree == 3 and entity.dxf.n_control_points > 0
            assert entity.construction_tool(), 'Spline cannot be constructed independently'
    matches = [] if args.expected_mm_segment is None else [length for length in lengths if abs(length-args.expected_mm_segment) < 0.002]
    if args.expected_mm_segment is not None:
        assert matches, f'DXF lacks a native {args.expected_mm_segment} mm segment'
    hatches = [entity for entity in space.query('HATCH') if not entity.dxf.solid_fill]
    if args.require_section_hatches:
        assert len(hatches) == 3, 'Full, half and broken-out sections must retain their hatch boundaries'
        for entity in hatches:
            assert entity.paths and entity.pattern and entity.pattern.lines
            assert entity.dxf.hatch_style == 0, 'Section holes require the normal odd-parity hatch rule'
    if args.require_hole_boundaries:
        assert len(hatches) == 1 and len(hatches[0].paths) == 2, 'The hollow section must retain separate outer and inner contours'
        assert hatches[0].dxf.hatch_style == 0, 'The inner contour must exclude hatching'
    report.update(sizeMm=size, text=text, entityCounts=dict(counts), sectionHatches=len(hatches),
                  sectionContourCounts=[len(entity.paths) for entity in hatches],
                  vectorLineCount=len(lengths), matchingVectorLengthsMm=matches)
    backend = pymupdf.PyMuPdfBackend()
    configuration = config.Configuration(background_policy=config.BackgroundPolicy.WHITE,
        color_policy=config.ColorPolicy.COLOR, min_lineweight=0.01, max_flattening_distance=0.001)
    context = RenderContext(document)
    requested_font = context.fonts['datumleaf']
    render_font = requested_font
    if render_font.family.casefold() != 'arial':
        # The DXF declares Arial. Use its local metric-compatible substitute
        # on Linux instead of ezdxf's unrelated default condensed font.
        render_font = fonts.font_manager.get_font_face('LiberationSans-Regular.ttf')
        assert render_font.family.casefold() == 'liberation sans', 'Install local Arial or Liberation Sans for independent text comparison'
        context.fonts['datumleaf'] = render_font
    report['readerFont'] = {'declared': 'Arial.ttf', 'defaultResolution': requested_font._asdict(), 'rendered': render_font._asdict()}
    Frontend(context, backend, config=configuration).draw_layout(space, finalize=True)
    rendered = backend.get_pdf_bytes(layout.Page(*size, units=layout.Units.mm),
        settings=layout.Settings(fit_page=False, scale=1), render_box=BoundingBox2d([(0,0),tuple(size)]))
    render_path = args.report.with_suffix('.rendered.pdf')
    render_path.write_bytes(rendered)
    native_pdf = fitz.open(stream=rendered, filetype='pdf')
    assert len(native_pdf) == 1
    actual_size = [native_pdf[0].rect.width*25.4/72,native_pdf[0].rect.height*25.4/72]
    # ezdxf 1.4.5 PyMuPdfRenderBackend truncates its own page dimensions to
    # whole points. DXF coordinates/header dimensions above remain strict;
    # raster comparison allows this reader's sub-pixel canvas quantization.
    assert all(actual <= expected and expected-actual < 25.4/72 for actual,expected in zip(actual_size,size)), 'Unexpected independent reader page dimensions'
    report['readerRenderSizeMm'] = actual_size
    if args.compare_pdf:
        reference = fitz.open(args.compare_pdf)
        reference_page = reference[args.pdf_page-1]
        native_ink,native_width,native_height = ink(native_pdf[0])
        reference_ink,reference_width,reference_height = ink(reference_page)
        width,height = max(native_width,reference_width),max(native_height,reference_height)
        native_ink = canvas(native_ink,native_width,native_height,width,height)
        reference_ink = canvas(reference_ink,reference_width,reference_height,width,height)
        comparison = {'pdf': str(args.compare_pdf.resolve()), 'pdfSha256': hashlib.sha256(args.compare_pdf.read_bytes()).hexdigest(),
            'missingInkFraction': missing_ink(reference_ink,native_ink,width,height),
            'extraInkFraction': missing_ink(native_ink,reference_ink,width,height),
            'tolerancePixelsAt72Dpi': 1}
        report['pdfComparison'] = comparison
        assert comparison['missingInkFraction'] < 0.04 and comparison['extraInkFraction'] < 0.04, f'DXF/PDF visible content differs: {comparison}'
    report['ok'] = True
except Exception as error:
    report['error'] = f'{type(error).__name__}: {error}'
finally:
    args.report.parent.mkdir(parents=True, exist_ok=True)
    args.report.write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
    print(json.dumps({'ok':report['ok'],'report':str(args.report),'error':report.get('error')},ensure_ascii=True))
if not report['ok']:
    sys.exit(1)
