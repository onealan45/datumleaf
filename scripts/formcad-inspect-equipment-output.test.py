"""Synthetic byte-level rejection tests; not CAD or browser acceptance evidence."""
import importlib.util
from pathlib import Path
import unittest
import xml.etree.ElementTree as ET

spec = importlib.util.spec_from_file_location('inspector', Path(__file__).with_name('formcad-inspect-equipment-output.py'))
inspector = importlib.util.module_from_spec(spec)
spec.loader.exec_module(inspector)


def fixture():
    projection = {'paperMm': [420, 297], 'views': []}
    root = ET.Element('svg', {'xmlns': 'http://www.w3.org/2000/svg', 'width': '420mm', 'height': '297mm', 'viewBox': '0 0 420 297'})
    for view, x, y in [('front', 20, 30), ('top', 20, 90), ('right', 100, 30), ('iso', 100, 90)]:
        paths = ['M 0 0 L 30 0 L 30 20 L 0 20 Z', 'M 4 5 C 8 2 20 18 26 5']
        projection['views'].append({'view': view, 'placement': [x, y], 'viewBox': [0, 0, 30, 20], 'scale': 1,
                                    'visible': paths, 'hidden': [], 'tangent': []})
        group = ET.SubElement(root, 'g', {'transform': f'translate({x} {y})', 'id': view})
        for path in paths:
            ET.SubElement(group, 'path', {'d': path, 'fill': 'none', 'stroke': '#000', 'stroke-width': '0.35'})
    return root, projection


class ActualOutputTests(unittest.TestCase):
    def test_actual_lines_curves_and_visible_ink_match_all_four_views(self):
        root, projection = fixture()
        result = inspector.inspect_svg(ET.tostring(root), projection)
        self.assertEqual(len(result['views']), 4)
        self.assertTrue(all(view['matchedPathCount'] == view['expectedPathCount'] == 2 for view in result['views']))
        self.assertTrue(all(view['nativePrimitiveCount'] == 5 for view in result['views']))

    def test_csv_exact_quantities_and_names_including_quoted_unicode(self):
        expected = [{'partNumber': 'PN-1', 'quantity': 2, 'name': '支架, A'}]
        result = inspector.read_csv('PN,Quantity,Name\r\nPN-1,2,"支架, A"\r\n'.encode(), expected)
        self.assertEqual(result['rows'], expected)
        for text in ['PN,Quantity,Name\nPN-1,3,"支架, A"\n',
                     'PN,Quantity,Name\nPN-1,1,"支架, A"\nPN-1,1,"支架, A"\n',
                     'PN,Quantity,Name\nPN-1,2,Wrong name\n']:
            with self.assertRaises(AssertionError):
                inspector.read_csv(text.encode(), expected)

    def test_metadata_cannot_replace_removed_model_paths(self):
        root, projection = fixture()
        ET.SubElement(root, 'metadata').text = '{"kind":"occt-hlr-exact"}'
        root.remove(root[0])
        with self.assertRaises(AssertionError):
            inspector.inspect_svg(ET.tostring(root), projection)

    def test_a_single_removed_native_curve_is_rejected(self):
        root, projection = fixture()
        root[0].remove(root[0][-1])
        with self.assertRaises(AssertionError):
            inspector.inspect_svg(ET.tostring(root), projection)

    def test_wrong_physical_scale_or_placement_is_rejected(self):
        for transform in ('translate(20 30) scale(0.9)', 'translate(23 30)'):
            root, projection = fixture()
            root[0].set('transform', transform)
            with self.assertRaises(AssertionError):
                inspector.inspect_svg(ET.tostring(root), projection)

    def test_present_vectors_hidden_by_white_paint_are_rejected(self):
        root, projection = fixture()
        ET.SubElement(root, 'rect', {'x': '0', 'y': '0', 'width': '420', 'height': '297', 'fill': 'white'})
        with self.assertRaisesRegex(AssertionError, 'not visibly rendered'):
            inspector.inspect_svg(ET.tostring(root), projection)

    def test_parser_preserves_serialized_zero_length_commands(self):
        root, _ = fixture()
        root[0][0].set('d', 'M 0 0 L 0 0 L 1 0')
        parsed = inspector.serialized_svg_primitives(root, [420, 297])
        self.assertIn(('l', (20, 30, 20, 30)), parsed)
        self.assertIn(('l', (20, 30, 21, 30)), parsed)

    def test_native_arc_uses_an_independent_curve_parser_at_small_paper_scales(self):
        view = {'placement': [26, 254], 'viewBox': [0, 0, 40, 20], 'scale': 0.0005,
                'visible': ['M 3.4 0 A 3.4 3.4 0 1 0 -3.4 0 A 3.4 3.4 0 1 0 3.4 0 Z'],
                'hidden': [], 'tangent': []}
        primitives = inspector.native_primitives(view)
        self.assertEqual(sum(kind == 'c' for kind, _ in primitives), 4)
        self.assertEqual(sum(kind == 'l' for kind, _ in primitives), 0)

    def test_degenerate_native_arcs_keep_their_actual_anchors_and_multiplicity(self):
        parsed = inspector.path_primitives('M 4 5 A 2 1.1547 300 0 1 4 5 A 2 1.1547 300 0 1 4 5', (1, 0, 0, 1, 0, 0))
        self.assertEqual(parsed, [('l', (4, 5, 4, 5)), ('l', (4, 5, 4, 5))])
        line = inspector.path_primitives('M 4 5 A 0 2 0 0 1 8 9', (1, 0, 0, 1, 0, 0))
        self.assertEqual(line, [('l', (4, 5, 8, 9))])

    def test_degenerate_native_path_is_matched_and_cannot_be_removed_or_displaced(self):
        for alteration in ('none', 'remove', 'displace'):
            root, projection = fixture()
            projection['views'][0]['hidden'].append('M 4 5 A 2 1 300 0 1 4 5 A 2 1 300 0 1 4 5')
            if alteration != 'remove':
                path = 'M 4 5 L 4 5 L 4 5' if alteration == 'none' else 'M 8 9 L 8 9 L 8 9'
                ET.SubElement(root[0], 'path', {'d': path, 'fill': 'none', 'stroke': '#000', 'stroke-width': '0.35'})
            if alteration == 'none':
                result = inspector.inspect_svg(ET.tostring(root), projection)
                self.assertEqual(result['views'][0]['matchedPathCount'], 3)
                self.assertEqual(result['views'][0]['nativeZeroExtentPathCount'], 1)
                self.assertEqual(result['views'][0]['serializedZeroExtentPathCount'], 1)
            else:
                with self.assertRaisesRegex(AssertionError, 'lost or displaced'):
                    inspector.inspect_svg(ET.tostring(root), projection)

    def test_matching_endpoints_cannot_hide_a_missing_middle_segment(self):
        identity = (1, 0, 0, 1, 0, 0)
        expected = inspector.path_primitives('M 0 0 L 30 0', identity)
        actual = inspector.path_primitives('M 0 0 L 10 0 M 20 0 L 30 0', identity)
        self.assertFalse(inspector.same_geometry(expected, actual, inspector.path_geometry(expected), inspector.path_geometry(actual)))

    def test_hidden_white_paths_cannot_count_as_delivered_geometry(self):
        root, projection = fixture()
        root[0][1].set('stroke', 'white')
        with self.assertRaises(AssertionError):
            inspector.inspect_svg(ET.tostring(root), projection)


if __name__ == '__main__':
    unittest.main()
