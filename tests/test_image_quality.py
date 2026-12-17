import unittest
from unittest.mock import patch

from PIL import Image, ImageDraw

from backend import image_quality


class VisualSignalsTests(unittest.TestCase):
    @staticmethod
    def image(offset=0, rgb=(220, 80, 20)):
        image = Image.new('RGBA', image_quality.GRID)
        ImageDraw.Draw(image).rectangle((24 + offset, 20, 60 + offset, 75), fill=(*rgb, 255))
        return image

    def test_reference_signals_detect_shift_without_claiming_semantic_quality(self):
        original = self.image()
        shifted = self.image(offset=8)
        identical = image_quality.compare_signals(original, original, original.convert('RGB'), original.convert('RGB'))
        moved = image_quality.compare_signals(original, shifted, original.convert('RGB'), shifted.convert('RGB'))
        self.assertEqual(identical['edgeOverlapPercent'], 100)
        self.assertEqual(identical['alphaSilhouetteOverlapPercent'], 100)
        self.assertLess(moved['edgeOverlapPercent'], 100)
        self.assertLess(moved['alphaSilhouetteOverlapPercent'], 100)
        self.assertEqual(moved['meanRgbChannelShift'], [0, 0, 0])

    def test_uniform_and_tiny_images_do_not_invent_edge_bounds(self):
        uniform = image_quality.image_signals(Image.new('RGB', (10, 10), 'white'))
        self.assertEqual(uniform['nearWhitePercent'], 100)
        self.assertEqual(uniform['edgeVariation'], 0)
        self.assertNotIn('edgeBoundsPercent', uniform)
        self.assertNotIn('edgeVariation', image_quality.image_signals(Image.new('RGB', (1, 1), 'white')))

    def test_ocr_compares_full_lines_without_accepting_wrong_numbers(self):
        with patch.object(image_quality, 'read_windows_ocr', return_value={
            'status': 'recognized', 'language': 'zh-Hans-CN', 'lines': ['产 品 主 视 图', '1200 mm'],
        }):
            outcome = image_quality.check_text('fixture.png', ['产品主视图', '200 mm', '１２００ mm'])
        self.assertEqual([row['matched'] for row in outcome['checks']], [True, False, True])
        self.assertEqual(outcome['language'], 'zh-Hans-CN')
        with patch.object(image_quality, 'read_windows_ocr', return_value={'status': 'timeout'}):
            self.assertIsNone(image_quality.check_text('fixture.png', ['产品主视图'])['checks'][0]['matched'])
