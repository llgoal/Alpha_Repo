"""Reads the words printed in a score that change how it is played.

The OCR that comes with homr reads every text on the page; this module picks
out the ones that matter and says what each one asks for:

    cresc.  dim.  decresc.              louder / softer little by little
    rit.  ritardando  rall.  accel.     slower / faster little by little
    a tempo  Tempo I                    back to the speed of before
    D.C. al Fine  D.S. al Coda  Fine    where to jump and where to stop
    1.  1.2.  1.-3.  3.                 numbers of the endings
    Play 3 times  3x                    how often a repeat is played
    8va  8vb                            an octave higher / lower
    1st time f, 2nd time p              loudness that changes on the repeat

find_words(texts) takes [(text, x0, y0, x1, y1), ...] and returns
[{"kind": "word", "type": "rit", "text": "poco rit.", "x0": ...}, ...];
find_octaves(texts, gray) does the same for 8va, whose dashed line on the
picture says how far it goes.
"""
import re
import unicodedata

COUNTS = {'two': 2, 'three': 3, 'four': 4, 'five': 5, 'twice': 2}


def plain(text):
    """Lower case, no accents, single spaces; dots and digits are kept."""
    t = unicodedata.normalize('NFKD', text)
    t = ''.join(c for c in t if not unicodedata.combining(c)).lower()
    return re.sub(r'\s+', ' ', t).strip()


def ending_numbers(text):
    """[1, 2] for "1.2.", "1., 2." or "1-2."; None when it is no ending
    number. A dot is needed: a bare "1" is a fingering."""
    t = re.sub(r'\s+', '', text).replace(':', '.').replace('\u2013', '-')
    if not re.fullmatch(r'\d(?:[.,\-]*\d)*[.,]', t) or '.' not in t:
        return None
    span = re.fullmatch(r'(\d)\.?-(\d)[.,]', t)
    if span and int(span.group(1)) < int(span.group(2)):
        return list(range(int(span.group(1)), int(span.group(2)) + 1))
    nums = [int(d) for d in re.findall(r'\d', t)]
    if any(n < 1 or n > 8 for n in nums) or nums != sorted(set(nums)):
        return None
    return nums


def play_count(t):
    """3 for "play 3 times", "3x", "x3" or "(3 times)"."""
    m = re.search(r'\b([2-8]|two|three|four|five) ?(?:x\b|times\b)', t) or re.fullmatch(r'\(?x ?([2-8])\)?', t)
    if m:
        return COUNTS.get(m.group(1)) or int(m.group(1))
    return None


LETTERS = r'(ppp|pp|p|mp|mf|fff|ff|f)'
TIMES = (r'(?:1st|first|1\.?) time[^a-z]*', r'(?:2nd|second|2\.?) time[^a-z]*')


def times_levels(t):
    """{"1": "f", "2": "p"} for "1st time f, 2nd time p" or "2nd time pp"."""
    out = {}
    for n, when in enumerate(TIMES, 1):
        m = re.search(when + LETTERS + r'\b', t)
        if m:
            out[str(n)] = m.group(1)
    return out if '2' in out else None


def word_of(text):
    """What one line of text asks for, or None."""
    t = plain(text)
    letters = re.sub(r'[^a-z0-9 ]', '', t).strip()
    if not letters:
        return None
    # D.C. and D.S. (the OCR drops or adds dots and spaces).
    joined = re.sub(r'[^a-z]', '', t)
    m = re.match(r'(?:dacapo|dalsegno|d\.? ?[cs](?=[^a-z]|al|$))', t) or re.match(r'dacapo|dalsegno', joined)
    if m:
        to = 'start' if joined.startswith(('dacapo', 'dc')) else 'segno'
        al = 'fine' if 'fine' in joined else 'coda' if 'coda' in joined else None
        return {'type': 'jump', 'to': to, 'al': al}
    if joined == 'fine':
        return {'type': 'fine'}
    if re.fullmatch(r'(?:al|to|alla)coda', joined):
        return {'type': 'toCoda'}
    if joined == 'coda':
        return {'type': 'coda'}
    levels = times_levels(t)
    if levels:
        return {'type': 'pass', 'levels': levels}
    if len(letters) <= 24:
        n = play_count(t)
        if n:
            return {'type': 'times', 'count': n}
    nums = ending_numbers(text)
    if nums:
        return {'type': 'ending', 'numbers': nums}
    if re.match(r'8 ?v[ae]\b', letters) or re.match(r'8 ?va', letters):
        return {'type': 'octave', 'shift': 1}
    if re.match(r'8 ?vb', letters):
        return {'type': 'octave', 'shift': -1}
    amount = 0.5 if re.search(r'\bpoco\b', letters) else 1.6 if re.search(r'\b(?:molto|assai)\b', letters) else 1
    if re.search(r'\b(?:a tempo|atempo|tempo i|tempo 1|tempo l|tempo primo|tempo 1o)\b', letters):
        return {'type': 'atempo'}
    if re.search(r'\b(?:rit|ritard|ritardando|riten|ritenuto|rall|rallent|rallentando|slowing|slow down)\b', letters):
        return {'type': 'rit', 'amount': amount}
    if re.search(r'\b(?:accel|acceler|accelerando|stringendo)\b', letters):
        return {'type': 'accel', 'amount': amount}
    if re.search(r'\b(?:decresc|decrescendo|dim|dimin|diminuendo)\b', letters):
        return {'type': 'dim', 'amount': amount}
    if re.search(r'\b(?:cresc|crescendo)\b', letters):
        return {'type': 'cresc', 'amount': amount}
    return None


def find_words(texts):
    out = []
    for text, x0, y0, x1, y1 in texts:
        w = word_of(text)
        if not w or w['type'] == 'octave':
            continue
        w.update({'kind': 'word', 'text': text.strip(), 'x0': round(x0, 1), 'x1': round(x1, 1), 'y0': round(y0, 1), 'y1': round(y1, 1)})
        out.append(w)
    return out


def octave_line(gray, word):
    """(end, dashes): where the dashed line after an "8va" or "8" ends and how
    many dashes it has. They go on to the right at about the height of the
    text, with gaps no wider than the text is high."""
    import cv2
    h, _ = gray.shape
    x0, x1 = int(word['x0']), int(word['x1'])
    y0, y1 = int(word['y0']), int(word['y1'])
    size = max(6, y1 - y0)
    ya, yb = max(0, y0 - size // 3), min(h, y1 + size // 3)
    band = gray[ya:yb, :]
    if band.size == 0:
        return x1, 0
    ink = cv2.adaptiveThreshold(band, 255, cv2.ADAPTIVE_THRESH_MEAN_C, cv2.THRESH_BINARY_INV, 31, 12)
    n, _, stats, _ = cv2.connectedComponentsWithStats(ink)
    # Dashes: low and wider than high, and not cut off by the band's edge (the
    # top of a note).
    dashes = sorted((int(s[0]), int(s[0] + s[2]), s[1] + s[3] / 2) for s in stats[1:n]
                    if s[1] > 0 and s[1] + s[3] < yb - ya and s[2] >= 3 and s[2] >= 0.12 * size and s[3] <= 0.3 * size and s[2] >= 1.3 * s[3])
    end, level, count = x1, None, 0
    for a, b, y in dashes:
        # The OCR's box may take in the first dashes.
        if b <= x0 + 0.5 * size or (level is not None and abs(y - level) > 0.3 * size):
            continue
        if a - end > 1.2 * size:
            break
        end, level, count = max(end, b), y, count + 1
    return end, count


def find_octaves(texts, gray):
    """"8va" and "8vb" with their lines, also as a bare "8" when a dashed line
    follows it (shift 0: above the notes it is up, below them down)."""
    out = []
    for text, x0, y0, x1, y1 in texts:
        w = word_of(text)
        bare = re.fullmatch(r'8[\s\-_.\u2013\u2014]*', text.strip())
        if not bare and not (w and w['type'] == 'octave'):
            continue
        word = {'kind': 'word', 'type': 'octave', 'shift': 0 if bare else w['shift'], 'text': text.strip(), 'x0': x0, 'y0': y0, 'y1': y1, 'x1': x1}
        end, dashes = octave_line(gray, word)
        if bare and dashes < 4:
            continue
        word['x1'] = end
        out.append(word)
    return out
