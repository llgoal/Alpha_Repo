"""Evening out the light on a photo (needs OpenCV, which homr brings along).

    ~/.scorelens/venv/bin/python -m unittest discover -s music-sheet-player/server/tests
"""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
try:
    import cv2
    import numpy as np
    import light
except ImportError:
    cv2 = None


def page():
    img = np.full((800, 1000), 240, np.uint8)
    for top in (150, 400, 650):
        for k in range(5):
            cv2.line(img, (60, top + 9 * k), (940, top + 9 * k), 20, 1)
        for x in range(100, 900, 60):
            cv2.ellipse(img, (x, top + 13), (6, 4), 0, 0, 360, 20, -1)
    return img


@unittest.skipIf(cv2 is None, 'OpenCV is not installed')
class Light(unittest.TestCase):
    def test_an_evenly_lit_page_is_not_touched(self):
        for img in (page(), (page() * 0.5).astype(np.uint8)):
            self.assertIs(light.even(img), img)

    def test_a_dark_side_gets_as_bright_as_the_other(self):
        shade = np.linspace(0.25, 1, 1000)[None, :]
        img = (page() * shade).astype(np.uint8)
        out = light.even(img)
        bare, printed = page() == 240, page() == 20
        for side in (np.s_[:, :200], np.s_[:, -200:]):
            self.assertGreater(np.median(out[side][bare[side]]), 215)
            self.assertLess(np.median(out[side][printed[side]]), 60)


if __name__ == '__main__':
    unittest.main()
