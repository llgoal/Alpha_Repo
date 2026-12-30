"""Reads the tempo from the words printed above the first staff.

Scores mark tempo with a number (a metronome mark, "♩ = 96") or with a word,
usually Italian (Allegro, Andante, Moderato…) and in beginner books often
English (Moderately, Slowly, Brightly…). The words go to quarter-note beats
per minute at the middle of their usual range; modifiers (molto, poco,
ma non troppo, con moto…) move that a little. OCR misreads a letter now and
then, so words are matched loosely.

find_tempo(texts) takes OCR text boxes [(text, top, left), …] and returns
{"bpm": 132, "text": "Allegro"} or None. A metronome number in the same text
wins over the word (it is exact), and is returned with the word as its text.
"""
import difflib
import re
import unicodedata

# Quarter-note beats per minute, about the middle of each word's range.
WORDS = {
    # Italian
    'grave': 40, 'largo': 50, 'larghissimo': 40, 'lento': 56, 'larghetto': 63,
    'adagio': 70, 'adagietto': 76, 'andante': 84, 'andantino': 92,
    'moderato': 108, 'allegretto': 116, 'allegro': 132, 'vivace': 160,
    'vivacissimo': 172, 'vivo': 160, 'presto': 180, 'prestissimo': 200,
    'maestoso': 84,
    # English (method books)
    'slowly': 66, 'slow': 66, 'moderately': 100, 'moderate': 100,
    'brightly': 132, 'bright': 132, 'lively': 138, 'fast': 152,
    'quickly': 152, 'gently': 80, 'flowing': 92,
}
# Two-word headings with their own tempo.
PHRASES = {
    'allegro moderato': 120, 'moderately slow': 80, 'moderately slowly': 80,
    'moderately fast': 120, 'moderately bright': 120, 'very slowly': 56,
    'very slow': 56, 'very fast': 176, 'march tempo': 112, 'tempo di marcia': 112,
    'waltz tempo': 152, 'tempo di valse': 152, 'tempo di valzer': 152,
    'tempo di minuetto': 108, 'minuet tempo': 108, 'andante con moto': 92,
    'andante cantabile': 80, 'allegro vivace': 150, 'allegro assai': 152,
    'allegro molto': 152, 'molto allegro': 152, 'allegro ma non troppo': 120,
    'allegro non troppo': 120, 'adagio molto': 60, 'poco allegro': 120,
    'poco adagio': 76, 'poco lento': 60, 'piu mosso': 0, 'meno mosso': 0,
}
# Short words OCR misreads as a tempo word too easily.
MIN_FUZZY_LEN = 5
# Not a tempo heading: these change the tempo along the way.
SKIP = ('a tempo', 'tempo i', 'tempo primo', 'rit', 'rall', 'accel', 'piu mosso', 'meno mosso')
NUMBER = re.compile(r'=\s*(\d{2,3})\b')


def _plain(text):
    """Lower case, no accents (più -> piu), letters, digits, '=' and spaces."""
    t = unicodedata.normalize('NFKD', text)
    t = ''.join(c for c in t if not unicodedata.combining(c)).lower()
    t = re.sub(r'[^a-z0-9= ]+', ' ', t)
    return re.sub(r'\s+', ' ', t).strip()


def _word_match(word):
    """The tempo word this OCR word stands for, or None. A loose match must
    start with the same letter and be about as long ("right" is no
    "bright", "following" no "flowing")."""
    if word in WORDS:
        return word
    if len(word) < MIN_FUZZY_LEN:
        return None
    near = [w for w in WORDS if w[0] == word[0] and abs(len(w) - len(word)) <= 1]
    best = difflib.get_close_matches(word, near, n=1, cutoff=0.84)
    return best[0] if best else None


def tempo_of_text(text):
    """{"bpm", "text"} for one line of text, or None."""
    plain = _plain(text)
    if not plain:
        return None
    num = NUMBER.search(plain)
    bpm_num = int(num.group(1)) if num and 30 <= int(num.group(1)) <= 240 else None
    words = [_word_match(w) or w for w in re.findall(r'[a-z]+', plain)]
    joined = ' '.join(words)
    if any(joined == s or joined.startswith(s + ' ') for s in SKIP):
        return None
    found = None
    # Longest phrase first, then single words.
    for phrase in sorted(PHRASES, key=len, reverse=True):
        if re.search(r'\b%s\b' % re.escape(phrase), joined):
            if PHRASES[phrase]:
                found = (phrase, PHRASES[phrase])
            break
    if not found:
        for w in words:
            if w in WORDS:
                found = (w, WORDS[w])
                break
    if not found and not bpm_num:
        return None
    if bpm_num:
        name = found[0].title() if found else ''
        return {'bpm': bpm_num, 'text': name}
    name, bpm = found
    # Modifiers on a single word: molto/assai push away from the middle,
    # poco and non troppo pull towards it, con moto moves on a little.
    if name in WORDS:
        if re.search(r'\b(molto|assai)\b', joined):
            bpm = round(bpm * (1.12 if bpm >= 108 else 0.88))
        elif re.search(r'\b(poco|non troppo)\b', joined):
            bpm = round(bpm + (108 - bpm) * 0.25)
        if re.search(r'\bcon moto\b', joined):
            bpm = round(bpm * 1.08)
    return {'bpm': bpm, 'text': text.strip()}


def find_tempo(texts):
    """texts: [(text, top, left), ...] from OCR above the first staff. The
    topmost, then leftmost line that reads as a tempo wins."""
    best = None
    for text, top, left in sorted(texts, key=lambda t: (round(t[1] / 20), t[2])):
        tempo = tempo_of_text(text)
        if tempo:
            best = tempo
            break
    return best


def text_area_bottom(gray):
    """How far down the page the words above the first staff can reach: the
    lowest point of the first staff's top line (a photo's lines slant and
    bend). gray: 2-D uint8 array. None when no staff line is found."""
    import cv2
    import numpy as np
    h, w = gray.shape
    ink = cv2.adaptiveThreshold(gray, 255, cv2.ADAPTIVE_THRESH_MEAN_C, cv2.THRESH_BINARY_INV, 31, 15)
    # Long horizontal strokes only (a slant breaks them into pieces that are
    # still far longer than any letter).
    lines = cv2.morphologyEx(ink, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_RECT, (max(20, w // 25), 1)))
    lines = cv2.dilate(lines, cv2.getStructuringElement(cv2.MORPH_RECT, (w // 50 + 1, 3)))
    n, label, stats, _ = cv2.connectedComponentsWithStats(lines)
    wide = [i for i in range(1, n) if stats[i][cv2.CC_STAT_WIDTH] > 0.3 * w]
    tops = [stats[i] for i in wide]
    if not tops:
        return None
    # A line under a title or a name stands alone; a staff line is followed
    # by others evenly spaced (or, slanted, has run together with them). The
    # edge of the paper slants too, with nothing below it.
    reach = 0.06 * max(h, w)
    ys = sorted({int(s[cv2.CC_STAT_TOP]) for s in tops})

    def edge(i):
        s = stats[i]
        x0, y0 = int(s[cv2.CC_STAT_LEFT]), int(s[cv2.CC_STAT_TOP])
        y1 = int(y0 + s[cv2.CC_STAT_HEIGHT] + reach)
        alone = seen = 0
        for x in np.linspace(x0, x0 + s[cv2.CC_STAT_WIDTH] - 1, 40).astype(int):
            own = np.flatnonzero(label[y0:y1, x] == i)
            if len(own):
                strokes = np.diff((ink[y0 + own[0]:y0 + own[0] + int(reach), x] > 0).astype(int), prepend=0)
                seen += 1
                alone += np.count_nonzero(strokes == 1) < 3
        return alone > 0.6 * seen

    def in_staff(i):
        s = stats[i]
        if s[cv2.CC_STAT_HEIGHT] > 0.01 * h:
            return not edge(i)
        y, gaps = int(s[cv2.CC_STAT_TOP]), []
        for below in ys:
            if below - y > 3 and len(gaps) < 2:
                gaps.append(below - y)
                y = below
        return len(gaps) == 2 and sum(gaps) < reach and max(gaps) <= 2.3 * min(gaps)

    tops = [stats[i] for i in wide if in_staff(i)] or tops
    first = min(tops, key=lambda s: s[cv2.CC_STAT_TOP])
    return int(first[cv2.CC_STAT_TOP] + first[cv2.CC_STAT_HEIGHT])


def tiles(strip):
    """The strip above the first staff is long and low; the OCR shrinks such
    a picture until the words are too small to find. So it is read in
    overlapping pieces about four times as wide as high, with the contrast
    stretched (a photo's print can be pale grey on grey)."""
    import numpy as np
    h, w = strip.shape
    lo, hi = np.percentile(strip, 1), np.percentile(strip, 99)
    if hi - lo > 10:
        strip = np.clip((strip.astype(np.float32) - lo) * (255.0 / (hi - lo)), 0, 255).astype(np.uint8)
    tw = max(4 * h, 400)
    if tw >= w:
        return [(0, strip)]
    out, x = [], 0
    while True:
        out.append((x, strip[:, x:x + tw]))
        if x + tw >= w:
            return out
        x = min(w - tw, x + int(tw * 0.75))
