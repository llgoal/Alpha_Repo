"""Finding the pages on a picture (needs OpenCV, which homr brings along).

    ~/.scorelens/venv/bin/python -m unittest discover -s music-sheet-player/server/tests
"""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
try:
    import cv2
    import numpy as np
    import pages
except ImportError:
    cv2 = None

W, H, SPACE = 900, 1270, 9
SYSTEMS = [150 + i * 220 for i in range(5)]  # the top line of each


def page(systems=SYSTEMS, height=H):
    """A white page of piano music: two staves with bar lines through both."""
    img = np.full((height, W), 255, np.uint8)
    for top in systems:
        for staff in (top, top + 90):
            for i in range(5):
                cv2.line(img, (60, staff + i * SPACE), (W - 60, staff + i * SPACE), 0, 1)
            for x in range(110, W - 80, 37):
                cv2.ellipse(img, (x, staff + (x * 7 % 9) * SPACE // 2), (6, 4), 0, 0, 360, 0, -1)
        for x in (60, 330, 600, W - 60):
            cv2.line(img, (x, top), (x, top + 90 + 4 * SPACE), 0, 2)
    return img


@unittest.skipIf(cv2 is None, 'OpenCV is not installed')
class Pages(unittest.TestCase):
    def boxes(self, img):
        return [p.box for p in pages.find_pages(img)]

    def test_one_page_stays_whole(self):
        for img in (page(), page()[:400], page()[:, :-60]):
            h, w = img.shape
            self.assertEqual(self.boxes(img), [[0, 0, w, h]])

    def test_a_picture_without_music_stays_whole(self):
        self.assertEqual(self.boxes(np.full((3000, 1000), 255, np.uint8)), [[0, 0, 1000, 3000]])

    def test_an_open_book_left_page_first(self):
        left, right = self.boxes(np.hstack([page(), page()]))
        self.assertEqual((left[0], left[2] + right[2], right[0]), (0, 2 * W, left[2]))
        self.assertAlmostEqual(right[0], W, delta=25)

    def test_a_tilted_book_on_a_table(self):
        book = cv2.copyMakeBorder(np.hstack([page(), page()]), 500, 500, 60, 60, cv2.BORDER_CONSTANT, value=70)
        h, w = book.shape
        for angle in (-2.5, 2.5):
            img = cv2.warpAffine(book, cv2.getRotationMatrix2D((w / 2, h / 2), angle, 1), (w, h), borderValue=70)
            found = pages.find_pages(img)
            self.assertEqual(len(found), 2)
            left, right = found
            # The fold leans: both boxes hold a little of the other page,
            # and that part is painted over.
            self.assertGreater(left.x1, right.x0)
            self.assertLess(left.y1 - left.y0, h - 400)
            for p in found:
                self.assertEqual(len(pages.find_pages(p.cut(img))), 1)

    def test_a_long_picture_is_cut_between_systems(self):
        long = np.vstack([page(), page(), page()])
        found = pages.find_pages(long)
        self.assertEqual(found[0].y0, 0)
        self.assertEqual(found[-1].y1, 3 * H)
        for a, b in zip(found, found[1:]):
            self.assertEqual(a.y1, b.y0)
            inside = [top for k in range(3) for top in (t + k * H for t in SYSTEMS) if top - 5 <= b.y0 <= top + 90 + 5 * SPACE]
            self.assertEqual(inside, [])
        # At the page ends, where the gap is largest.
        self.assertEqual(len(found), 3)

    def test_a_phone_screenshot_is_one_page(self):
        img = np.full((2170, 1000), 30, np.uint8)
        img[300:300 + H, 50:50 + W] = page()
        self.assertEqual(len(pages.find_pages(img)), 1)


if __name__ == '__main__':
    unittest.main()
