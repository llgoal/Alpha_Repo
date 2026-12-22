# python3 -m unittest discover music-sheet-player/server/tests
# Words and numbers on the page that change how it is played.
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from score_text import ending_numbers, find_octaves, find_words, word_of  # noqa: E402


def kind(text):
    w = word_of(text)
    return w and w['type']


class ScoreText(unittest.TestCase):
    def test_jumps(self):
        self.assertEqual(word_of('D.C. al Fine'), {'type': 'jump', 'to': 'start', 'al': 'fine'})
        self.assertEqual(word_of('D. C. al Fine')['al'], 'fine')
        self.assertEqual(word_of('Da Capo al Fine')['to'], 'start')
        self.assertEqual(word_of('D.S. al Coda'), {'type': 'jump', 'to': 'segno', 'al': 'coda'})
        self.assertEqual(word_of('D.S.al Fine')['to'], 'segno')
        self.assertEqual(word_of('Dal Segno al Fine')['to'], 'segno')
        self.assertEqual(word_of('D.C.')['al'], None)
        self.assertEqual([kind(t) for t in ('Fine', 'To Coda', 'Coda', 'CODA')], ['fine', 'toCoda', 'coda', 'coda'])

    def test_endings_need_a_dot(self):
        self.assertEqual(ending_numbers('1.'), [1])
        self.assertEqual(ending_numbers('1.2.'), [1, 2])
        self.assertEqual(ending_numbers('1., 2.'), [1, 2])
        self.assertEqual(ending_numbers('1.-3.'), [1, 2, 3])
        self.assertEqual(ending_numbers('3.'), [3])
        for text in ('1', '53', '12', '4/4', '20.', '1.1.', '2.1.'):  # fingerings, numbers
            self.assertIsNone(ending_numbers(text), text)

    def test_times(self):
        self.assertEqual(word_of('Play 3 times'), {'type': 'times', 'count': 3})
        self.assertEqual(word_of('play three times')['count'], 3)
        self.assertEqual(word_of('3x')['count'], 3)
        self.assertEqual(word_of('(4 times)')['count'], 4)

    def test_loudness_and_speed(self):
        self.assertEqual([kind(t) for t in ('cresc.', 'crescendo', 'dim.', 'decresc.', 'diminuendo')], ['cresc', 'cresc', 'dim', 'dim', 'dim'])
        self.assertEqual([kind(t) for t in ('rit.', 'ritardando', 'rall.', 'accel.', 'a tempo', 'Tempo I')], ['rit', 'rit', 'rit', 'accel', 'atempo', 'atempo'])
        self.assertLess(word_of('poco rit.')['amount'], 1)
        self.assertGreater(word_of('molto rit.')['amount'], 1)
        self.assertEqual(word_of('1st time f, 2nd time p'), {'type': 'pass', 'levels': {'1': 'f', '2': 'p'}})
        self.assertEqual(word_of('(2nd time pp)')['levels'], {'2': 'pp'})

    def test_other_text_says_nothing(self):
        for text in ('Brother John', 'Allegro', 'Time for breakfast', 'EXTENDED POSITION', 'finely', 'dimmed', 'Right hand', 'p', 'mf',
                     '(1770-1827)', 'Ped.', 'come on', 'Dec', 'Dcember', '23', 'Critter', 'First time only', ''):
            self.assertIsNone(word_of(text), text)

    def test_places_are_kept(self):
        words = find_words([('rit.', 10, 20, 50, 34), ('Dear old friend', 0, 0, 9, 9)])
        self.assertEqual(words, [{'kind': 'word', 'type': 'rit', 'amount': 1, 'text': 'rit.', 'x0': 10, 'y0': 20, 'x1': 50, 'y1': 34}])

    def test_octave_line(self):
        try:
            import cv2
            import numpy as np
        except ImportError:
            self.skipTest('needs OpenCV')
        page = np.full((200, 800), 255, np.uint8)
        cv2.putText(page, '8va', (100, 100), cv2.FONT_HERSHEY_SIMPLEX, 0.9, 0, 2)
        for x in range(165, 400, 22):
            cv2.rectangle(page, (x, 84), (x + 12, 86), 0, -1)
        cv2.rectangle(page, (600, 84), (612, 86), 0, -1)  # not part of it
        box = (100, 76, 152, 102)
        words = find_octaves([('8va', *box), ('8', 500, 76, 515, 102)], page)
        self.assertEqual(len(words), 1)  # a bare 8 with no line is a number
        self.assertEqual(words[0]['shift'], 1)
        self.assertAlmostEqual(words[0]['x1'], 397, delta=3)


if __name__ == '__main__':
    unittest.main()
