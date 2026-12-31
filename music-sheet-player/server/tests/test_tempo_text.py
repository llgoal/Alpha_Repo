# python3 -m unittest discover music-sheet-player/server/tests
# Tempo words and metronome marks read by OCR above the first staff.
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from tempo_text import find_tempo, tempo_of_text, text_area_bottom  # noqa: E402


def bpm(text):
    t = tempo_of_text(text)
    return t and t['bpm']


class TempoText(unittest.TestCase):
    def test_italian_and_english_words(self):
        self.assertEqual(bpm('Allegro'), 132)
        self.assertEqual(bpm('Andante'), 84)
        self.assertEqual(bpm('Moderato'), 108)
        self.assertEqual(bpm('Adagio'), 70)
        self.assertEqual(bpm('Moderately'), 100)
        self.assertEqual(bpm('Slowly'), 66)
        self.assertEqual(tempo_of_text('Allegretto')['text'], 'Allegretto')

    def test_phrases_and_modifiers(self):
        self.assertEqual(bpm('Allegro moderato'), 120)
        self.assertEqual(bpm('Andante con moto'), 92)
        self.assertEqual(bpm('Moderately fast'), 120)
        self.assertEqual(bpm('Allegro ma non troppo'), 120)
        self.assertEqual(bpm('Presto molto'), round(180 * 1.12))
        self.assertEqual(bpm('Più mosso'), None)  # a change along the way

    def test_ocr_slips(self):
        self.assertEqual(bpm('Allegr0'), 132)
        self.assertEqual(bpm('Andanle'), 84)
        self.assertEqual(bpm('MODERATO'), 108)

    def test_not_tempo(self):
        for text in ('Right hand', 'following', 'EXTENDED POSITION', '23', '5 3', 'a tempo', 'rit.', 'Waltz'):
            self.assertIsNone(tempo_of_text(text), text)

    def test_number_wins(self):
        self.assertEqual(tempo_of_text('Moderato J=100'), {'bpm': 100, 'text': 'Moderato'})
        self.assertEqual(tempo_of_text('=88'), {'bpm': 88, 'text': ''})
        self.assertIsNone(tempo_of_text('= 5'))

    def test_topmost_line_wins(self):
        texts = [('1', 40, 300), ('Andante', 52, 120), ('Allegro', 400, 100)]
        self.assertEqual(find_tempo(texts)['bpm'], 84)
        self.assertIsNone(find_tempo([('3', 10, 10)]))

    def test_a_line_under_a_name_is_no_staff(self):
        try:
            import cv2  # noqa: F401
            import numpy as np
        except ImportError:
            self.skipTest('needs OpenCV')
        page = np.full((1200, 900), 255, np.uint8)
        page[137:139, 560:890] = 60  # "Name of the book" underlined
        for top in (203, 298):
            for k in range(5):
                page[top + 9 * k, 40:890] = 120
        self.assertAlmostEqual(text_area_bottom(page), 205, delta=4)

    def test_the_edge_of_the_paper_is_no_staff(self):
        try:
            import cv2
            import numpy as np
        except ImportError:
            self.skipTest('needs OpenCV')
        page = np.full((1200, 900), 110, np.uint8)  # the wall
        cv2.fillPoly(page, [np.array([[0, 20], [899, 45], [899, 1199], [0, 1199]])], 235)
        cv2.line(page, (0, 19), (899, 44), 60, 2)
        for top in (203, 298):
            for k in range(5):
                cv2.line(page, (40, top + 9 * k), (890, top + 9 * k + 14), 90, 1)
        self.assertAlmostEqual(text_area_bottom(page), 220, delta=6)


if __name__ == '__main__':
    unittest.main()
