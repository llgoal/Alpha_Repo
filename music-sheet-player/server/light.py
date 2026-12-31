"""Evens out the light on a photo: a page lit from one side is pale grey at
one end and nearly black at the other, and staff lines get lost there."""

EVEN = 0.75  # a page whose dark parts keep this share of the light stays as it is


def paper(gray):
    """The picture without its print: the brightness of the bare paper at
    every place, a quarter of the picture's size. gray: 2-D uint8 array."""
    import cv2
    h, w = gray.shape
    small = cv2.resize(gray, (max(1, w // 4), max(1, h // 4)), interpolation=cv2.INTER_AREA)
    r = max(3, int(max(small.shape) * 0.02)) | 1
    bare = cv2.morphologyEx(small, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (r, r)))
    return cv2.GaussianBlur(bare, (0, 0), r / 2)


def even(gray):
    """The picture as if lit evenly; the very same one when it already is."""
    import cv2
    import numpy as np
    h, w = gray.shape
    bare = paper(gray)
    dark, bright = np.percentile(bare, (10, 90))
    if dark >= EVEN * bright:
        return gray
    bare = cv2.resize(bare, (w, h), interpolation=cv2.INTER_LINEAR).astype(np.float32)
    return np.clip(gray * (235.0 / np.maximum(bare, 20)), 0, 255).astype(np.uint8)
