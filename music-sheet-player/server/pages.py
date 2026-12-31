"""Finds the pages on one picture: an open book shows two side by side, a long
screenshot has several one below another. homr reads a single page only: it
fails on two side by side, and very long pages lose their small print.

find_pages(gray) gives the pages in reading order. An ordinary picture of one
page comes back whole.
"""
from dataclasses import dataclass

import cv2
import numpy as np

STRIPS = 180        # places across the picture where staves are looked for
TALL = 2.3          # height / width from which a picture is cut into pages
                    # (a phone's own screenshots are 2.2)
CHUNK = (0.75, 1.5)  # height / width of such a piece


@dataclass
class Page:
    x0: int
    y0: int
    x1: int
    y1: int
    # Across a book photographed at a slant the fold is not upright: what is
    # on its other side, as a line (x at the top, x at the bottom, side).
    fold: tuple = None

    @property
    def box(self):
        return [self.x0, self.y0, self.x1 - self.x0, self.y1 - self.y0]

    def cut(self, img):
        """The page's part of the picture; what lies beyond the fold is
        painted over in the colour of the paper."""
        out = img[self.y0:self.y1, self.x0:self.x1].copy()
        if self.fold:
            top, bottom, side = self.fold
            far = out.shape[1] + abs(top - bottom) + 9 if side > 0 else -abs(top - bottom) - 9
            a, b = top - self.x0, bottom - self.x0
            shape = np.array([[a, 0], [far, 0], [far, out.shape[0]], [b, out.shape[0]]], np.int32)
            paper = np.percentile(out.reshape(-1, out.shape[2] if out.ndim == 3 else 1), 70, axis=0)
            cv2.fillPoly(out, [shape], [float(v) for v in paper])
        return out


def staff_points(gray):
    """Where five evenly spaced lines cross narrow strips of the picture:
    an array of (x, y of the middle line, distance of the lines)."""
    h, w = gray.shape
    ink = cv2.adaptiveThreshold(gray, 1, cv2.ADAPTIVE_THRESH_MEAN_C, cv2.THRESH_BINARY_INV, 41, 9)
    width = max(12, w // (STRIPS // 2))
    points = []
    for x in range(0, w - width + 1, max(1, w // STRIPS)):
        rows = ink[:, x:x + width].mean(axis=1) > 0.7
        edges = np.flatnonzero(np.diff(np.concatenate([[0], rows.astype(np.int8), [0]])))
        tops, ends = edges[::2], edges[1::2]
        lines = (tops + ends - 1) / 2.0
        thin = (ends - tops) <= max(3, w // 300)
        lines = lines[thin]
        i = 0
        while i + 4 < len(lines):
            gaps = np.diff(lines[i:i + 5])
            space = gaps.mean()
            if 4 <= space <= w / 25 and np.abs(gaps - space).max() <= max(1.0, 0.2 * space):
                points.append((x + width / 2.0, lines[i + 2], space))
                i += 5
            else:
                i += 1
    return np.array(points).reshape(-1, 3)


def find_fold(gray, points):
    """(x at the top, x at the bottom) of the empty line between two pages
    side by side, or None. The staves of one page run across its whole width,
    so nowhere in the middle do all of them stop."""
    h, w = gray.shape
    if len(points) < 40:
        return None
    found = []  # for every slant: (gap, its middle, slant, next largest gap)
    for slant in np.arange(-0.07, 0.0701, 0.01):
        xs = np.sort(points[:, 0] - slant * (points[:, 1] - h / 2))
        gaps = np.diff(xs)
        middle = (xs[:-1] + xs[1:]) / 2
        # Two pages are about equally wide.
        left, right = middle - xs[0], xs[-1] - middle
        k = int(np.where(np.minimum(left, right) > 0.7 * np.maximum(left, right), gaps, 0).argmax())
        found.append((gaps[k], middle[k], slant, np.delete(gaps, k).max()))
    gap, x, slant, others = max(found)
    # Where the staves are hard to see there are other gaps like it.
    if gap < max(0.018 * w, 2.2 * others):
        return None
    side = points[:, 0] - slant * (points[:, 1] - h / 2) > x
    # Pages, not two lines of music with a hole in them.
    if min(np.unique(points[s, 0], return_counts=True)[1].max() for s in (side, ~side)) < 3:
        return None
    x, slant = widest_blank(gray, points, [f[:3] for f in found if f[0] > 0.5 * gap]) or (x, slant)
    return int(x - slant * h / 2), int(x + slant * h / 2)


def widest_blank(gray, points, places):
    """(x, slant) of the widest strip without ink near one of the places
    (gap, x, slant), or None. Staves are hard to see at their clefs and where
    the paper bends, so the middle between those found can lie on a clef."""
    h, w = gray.shape
    room = int(0.02 * w)
    x0 = max(0, int(min(x - gap / 2 for gap, x, _ in places)) - room - int(0.07 * h / 2))
    x1 = min(w, int(max(x + gap / 2 for gap, x, _ in places)) + room + int(0.07 * h / 2))
    y0, y1 = int(points[:, 1].min()), int(points[:, 1].max()) + 1
    ink = cv2.adaptiveThreshold(gray[y0:y1, x0:x1], 1, cv2.ADAPTIVE_THRESH_MEAN_C, cv2.THRESH_BINARY_INV, 41, 9)
    best = None
    for gap, x, slant in places:
        upright = cv2.warpAffine(ink, np.float32([[1, -slant, slant * (h / 2 - y0)], [0, 1, 0]]), (x1 - x0, y1 - y0), flags=cv2.INTER_NEAREST)
        a = max(0, int(x - gap / 2) - room - x0)
        blank = (upright[:, a:int(x + gap / 2) + room - x0].mean(axis=0) < 0.012).astype(np.uint8)
        # The crease itself may show as a thin dark line.
        blank = cv2.morphologyEx(blank[None], cv2.MORPH_CLOSE, np.ones((1, 9), np.uint8))[0]
        edges = np.flatnonzero(np.diff(np.concatenate([[0], blank.astype(np.int8), [0]]))).reshape(-1, 2)
        for left, right in edges.tolist():
            size = right - left - 0.1 * abs(slant) * w
            if best is None or size > best[0]:
                best = (size, x0 + a + (left + right) / 2, slant)
    return best and best[1:]


def staves(points):
    """The staves as (top line, bottom line), from the top down. Good for
    level staves, as screenshots have them; a slanted photo gives rough ones."""
    if not len(points):
        return []
    space = float(np.median(points[:, 2]))
    ys = np.sort(points[:, 1])
    groups = np.split(ys, np.flatnonzero(np.diff(ys) > 1.5 * space) + 1)
    most = max(len(g) for g in groups)
    return [(float(np.median(g)) - 2 * space, float(np.median(g)) + 2 * space)
            for g in groups if len(g) >= max(3, 0.15 * most)]


def joined(ink, top, bottom):
    """True when a line goes down all the way from one staff to the next: the
    bar lines of a piano system do, and nothing between two systems."""
    band = ink[int(top):int(bottom) + 1]
    if not len(band):
        return True
    # A line that leans a little stays within three pixels.
    wide = cv2.dilate(band, np.ones((1, 3), np.uint8))
    return bool((wide.mean(axis=0) > 0.97).any())


def cut_tall(gray, points):
    """The heights at which a long page is cut, never inside a system."""
    h, w = gray.shape
    lines = staves(points)
    ink = cv2.adaptiveThreshold(gray, 1, cv2.ADAPTIVE_THRESH_MEAN_C, cv2.THRESH_BINARY_INV, 41, 9)
    places = []  # (y, size of the gap)
    for (_, above), (below, _) in zip(lines, lines[1:]):
        if joined(ink, above, below):
            continue
        # In the widest empty band, so that words stay with their system.
        empty = ink[int(above) + 2:int(below) - 1].sum(axis=1) <= 0.002 * w
        edges = np.flatnonzero(np.diff(np.concatenate([[0], empty.astype(np.int8), [0]])))
        if not len(edges):
            continue
        bands = edges.reshape(-1, 2)
        a, b = bands[int((bands[:, 1] - bands[:, 0]).argmax())]
        places.append((int(above) + 2 + int(a + b) // 2, below - above))
    cuts, start = [], 0
    while h - start > CHUNK[1] * w:
        near = [p for p in places if CHUNK[0] * w <= p[0] - start <= CHUNK[1] * w]
        # The largest gap: where one page ended and the next began.
        chosen = max(near, key=lambda p: p[1]) if near else next((p for p in places if p[0] - start > CHUNK[1] * w), None)
        if chosen is None:
            break
        cuts.append(chosen[0])
        start = chosen[0]
    return cuts


def find_pages(gray):
    h, w = gray.shape
    points = staff_points(gray)
    fold = find_fold(gray, points)
    if fold:
        top, bottom = fold
        # Without the table above and below the book. Room is left for a
        # title, and for what hangs under the last staff.
        y0 = max(0, int(points[:, 1].min() - 0.14 * w))
        y1 = min(h, int(points[:, 1].max() + 0.07 * w))
        at = lambda y: top + (bottom - top) * y / h
        a, b = int(round(at(y0))), int(round(at(y1)))
        slanted = abs(a - b) > 2
        halves = [Page(0, y0, max(a, b), y1, (a, b, 1) if slanted else None),
                  Page(min(a, b), y0, w, y1, (a, b, -1) if slanted else None)]
    else:
        halves = [Page(0, 0, w, h)]
    pages = []
    for p in halves:
        pw, ph = p.x1 - p.x0, p.y1 - p.y0
        cuts = []
        if ph > TALL * pw and not (p.fold and fold):
            part = gray[p.y0:p.y1, p.x0:p.x1]
            cuts = cut_tall(part, staff_points(part))
        edges = [0] + cuts + [ph]
        for a, b in zip(edges, edges[1:]):
            pages.append(Page(p.x0, p.y0 + a, p.x1, p.y0 + b, p.fold))
    return pages
