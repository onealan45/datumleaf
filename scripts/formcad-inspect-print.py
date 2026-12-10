#!/usr/bin/env python3
"""Independently inspect Chromium-produced PDF text and physical vector lengths."""
import argparse
import hashlib
import importlib.metadata
import json
from pathlib import Path
import sys

import fitz

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--pdf', type=Path, required=True)
parser.add_argument('--report', type=Path, required=True)
parser.add_argument('--pages', type=int, required=True)
parser.add_argument('--expect-text', action='append', default=[])
parser.add_argument('--expected-mm-segment', type=float)
args = parser.parse_args()
report = {'schema': 'formcad.print-pdf-inspection/v1', 'ok': False,
          'engine': 'PyMuPDF', 'version': importlib.metadata.version('PyMuPDF'),
          'pdf': {'path': str(args.pdf.resolve()), 'sha256': hashlib.sha256(args.pdf.read_bytes()).hexdigest()},
          'expectedText': args.expect_text, 'pages': []}
try:
    document = fitz.open(args.pdf)
    assert len(document) == args.pages, f'Expected {args.pages} actual PDF pages; got {len(document)}'
    all_text = ''
    for page in document:
        text = page.get_text('text')
        all_text += text
        lengths = []
        for drawing in page.get_drawings():
            for item in drawing['items']:
                if item[0] == 'l':
                    lengths.append((item[1] - item[2]).norm() * 25.4 / 72)
        matches = [] if args.expected_mm_segment is None else [length for length in lengths if abs(length - args.expected_mm_segment) < 0.02]
        if args.expected_mm_segment is not None:
            assert matches, f'Page {page.number + 1} lacks the independently expected {args.expected_mm_segment} mm vector segment'
        report['pages'].append({'page': page.number + 1,
                                'sizeMm': [page.rect.width * 25.4 / 72, page.rect.height * 25.4 / 72],
                                'text': text, 'vectorLineCount': len(lengths), 'matchingVectorLengthsMm': matches,
                                'embeddedFontCount': sum(bool(document.extract_font(font[0])[3]) for font in page.get_fonts())})
    normalized = ''.join(all_text.split())
    for expected in args.expect_text:
        assert ''.join(expected.split()) in normalized, f'Printed PDF lost expected text: {expected}'
    report['ok'] = True
except Exception as error:
    report['failure'] = str(error)
finally:
    args.report.parent.mkdir(parents=True, exist_ok=True)
    args.report.write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
print(json.dumps({'ok': report['ok'], 'report': str(args.report.resolve()), 'failure': report.get('failure')}, ensure_ascii=False))
sys.exit(0 if report['ok'] else 1)
