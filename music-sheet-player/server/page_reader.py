"""Reads the page itself with the app's own omr.js, run here in V8
(mini-racer): where the staves and bar lines are, hairpins, segno and coda.
homr does not report these; the app joins both answers (OMR.combine).

    python page_reader.py picture.jpg      prints the reading as JSON

It runs as a process of its own, so that a crash or a hang in V8 cannot take
the server down.
"""
import json
import subprocess
import sys
from pathlib import Path

import light

APP_DIR = Path(__file__).resolve().parent.parent
FILES = ('marks.js', 'order.js', 'omr.js')
TIME_LIMIT = 90  # seconds
NOT_INSTALLED = 3  # exit code


class NotInstalled(Exception):
    pass


def read_page(img):
    """The reading of a picture file as OMR.pack() gives it, a dict."""
    done = subprocess.run([sys.executable, str(Path(__file__).resolve()), str(img)],
                          capture_output=True, text=True, encoding='utf-8', timeout=TIME_LIMIT)
    if done.returncode == NOT_INSTALLED:
        raise NotInstalled()
    if done.returncode:
        raise RuntimeError('exit %d %s' % (done.returncode, done.stderr.strip()[-300:]))
    return json.loads(done.stdout)


def main(img):
    try:
        import py_mini_racer
    except ImportError:
        return NOT_INSTALLED
    import cv2
    gray = cv2.imread(img, cv2.IMREAD_GRAYSCALE)
    if gray is None:
        print('not a picture', file=sys.stderr)
        return 1
    gray = light.even(gray)
    h, w = gray.shape
    # Without its default of one thread for everything V8 is twice as fast.
    py_mini_racer.init_mini_racer(flags=())
    js = py_mini_racer.MiniRacer()
    try:
        for name in FILES:
            js.eval((APP_DIR / name).read_text(encoding='utf-8') + '\n;0')
        pixels = js.eval('globalThis.pixels = new Uint8Array(%d); pixels' % (w * h))
        pixels[:] = gray.tobytes()
        sys.stdout.reconfigure(encoding='utf-8')
        print(js.eval('OMR.pack(OMR.recognize(pixels, %d, %d))' % (w, h)))
    finally:
        js.close()  # or its threads keep the process from ending
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1]))
