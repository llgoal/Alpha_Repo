"""ScoreLens recognition server: serves the app and reads scores with homr.

    python server.py [--port 8765]

GET  /                  the app (index.html and its files)
GET  /api/health        {"ok": true, "engine": "homr"}  (needs the key)
POST /api/login         {"pin": "12345678"} -> {"ok": true, "key": ...}
POST /api/recognize     body = a picture (PNG/JPEG) of one or more pages;
                        returns {"pages": [...]}, one answer for each page:
                        homr's notes, the words (OCR), and "page", what the
                        app's own reader finds (staves, hairpins, segno)

The key is made on first start and kept in ~/.scorelens/key. The app sends
it in the X-ScoreLens-Key header. A new phone or computer types the 8-digit
PIN from ~/.scorelens/pin once (the same PIN as Frame Studio's when that is
installed), or opens  <url>/#key=<key>  once. The login and every request
with the key in the header also set the key as an HttpOnly cookie, so the
browser keeps it even when it clears the page's own storage (Safari does
that for sites not opened for 7 days).
"""
import argparse
import hashlib
import ipaddress
import json
import os
import re
import secrets
import shutil
import subprocess
import sys
import tempfile
import threading
import time
from collections import OrderedDict
from concurrent.futures import ThreadPoolExecutor, wait
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from pathlib import Path
from http.cookies import SimpleCookie
from urllib.parse import unquote

sys.path.insert(0, str(Path(__file__).resolve().parent))
import musicxml_events  # noqa: E402
import page_reader  # noqa: E402
import pages  # noqa: E402
import score_text  # noqa: E402
import tempo_text  # noqa: E402

APP_DIR = Path(__file__).resolve().parent.parent
STATE_DIR = Path.home() / '.scorelens'
MAX_BYTES = 25 * 1024 * 1024
COOKIE = 'scorelens_key'
COOKIE_DAYS = 400  # the longest a browser keeps a cookie
HOMR = shutil.which('homr') or str(Path(sys.executable).parent / 'homr')
LOCK = threading.Lock()  # one picture at a time: homr uses every core
LONGEST = 2200  # pixels on a page's longer side; homr does not need more
# The last answers by the picture's hash. A phone that loses the connection
# while it waits (locked, another app opened) asks again and gets it at once.
ANSWERS = OrderedDict()
ANSWERS_KEPT = 8


def load_key():
    STATE_DIR.mkdir(exist_ok=True)
    f = STATE_DIR / 'key'
    if not f.exists():
        f.write_text(secrets.token_urlsafe(18))
        os.chmod(f, 0o600)
    return f.read_text().strip()


def load_pin(state_dir=None, frame_studio_pin=None):
    """An 8-digit number that is easy to type on a phone; trading it for the
    key is rate-limited (see Handler.login). On first start it takes Frame
    Studio's PIN when that app is installed, so one number opens both."""
    state_dir = state_dir or STATE_DIR
    other = frame_studio_pin or (Path.home() / '.framestudio' / 'pin')
    state_dir.mkdir(exist_ok=True)
    f = state_dir / 'pin'
    if not f.exists():
        try:
            pin = other.read_text().strip()
        except OSError:
            pin = ''
        if not re.fullmatch(r'\d{8}', pin):
            pin = '%08d' % secrets.randbelow(10 ** 8)
        f.write_text(pin)
        os.chmod(f, 0o600)
    return f.read_text().strip()


class Homr:
    """homr kept loaded in this process (models load once, not per page);
    the command line is the fallback if its internals ever change."""

    def __init__(self):
        self.run = None
        try:
            import onnxruntime as ort
            from homr.main import ProcessingConfig, download_weights, process_image
            from homr.music_xml_generator import XmlGeneratorArguments
            ort.set_default_logger_severity(3)
            download_weights(False, False, False)
            # No title OCR: the app does not use it and it costs time.
            cfg = ProcessingConfig(False, False, False, False, -1, False, False, False, False)
            self.run = lambda path: process_image(path, cfg, XmlGeneratorArguments(False, None, None))
            print('homr loaded in-process', flush=True)
        except Exception as e:  # noqa: BLE001
            print('homr in-process unavailable (%s); using the command line' % e, flush=True)

    def __call__(self, img):
        if self.run:
            self.run(str(img))
        else:
            subprocess.run([HOMR, '--no-title', str(img)], cwd=img.parent, capture_output=True, text=True, timeout=300)
        return img.with_suffix('.musicxml')


HOMR_RUN = None
OCR = None  # RapidOCR (installed with homr), loaded on first use


def get_ocr():
    """RapidOCR set up for whole pages: no upscaling, no shrinking of a page
    the app sends (2200 px) and no rotated-text pass."""
    global OCR
    if OCR is None:
        from rapidocr import RapidOCR
        try:
            OCR = RapidOCR(params={'Global.use_cls': False, 'Det.limit_type': 'max', 'Det.limit_side_len': 2240})
        except Exception:  # noqa: BLE001  (an older rapidocr)
            OCR = RapidOCR()
    return OCR


def read_strip_tempo(gray, bottom):
    """The tempo read from the strip above the first staff alone, in pieces
    with the contrast stretched: finds pale print the whole page's reading
    misses."""
    texts = []
    for x0, tile in tempo_text.tiles(gray[:bottom]):
        out = get_ocr()(tile)
        if out and out.txts is not None:
            texts += [(t, float(b[0][1]), float(b[0][0]) + x0) for b, t in zip(out.boxes, out.txts)]
    return tempo_text.find_tempo(texts)


def read_words(img):
    """(tempo, words): the tempo printed above the first staff ("Allegro",
    "Moderately", "\u2669 = 96"), or None, and the words that shape the
    playing ("rit.", "D.C. al Fine", "1.2.", see score_text.py), read with
    the OCR that comes with homr. (None, []) when it is missing."""
    try:
        import cv2
        gray = cv2.imread(str(img), cv2.IMREAD_GRAYSCALE)
        if gray is None:
            return None, []
        out = get_ocr()(gray)
        texts = []
        if out and out.txts is not None:
            for box, text in zip(out.boxes, out.txts):
                xs, ys = [float(p[0]) for p in box], [float(p[1]) for p in box]
                texts.append((text, min(xs), min(ys), max(xs), max(ys)))
        words = score_text.find_words(texts) + score_text.find_octaves(texts, gray)
        tempo, bottom = None, tempo_text.text_area_bottom(gray)
        if bottom and bottom >= 20:
            tempo = tempo_text.find_tempo([(t, y0, x0) for t, x0, y0, _, _ in texts if y0 < bottom])
            tempo = tempo or read_strip_tempo(gray, bottom)
        return tempo, words
    except Exception as e:  # noqa: BLE001  (the notes matter more than the words)
        print('text OCR failed: %s' % e, flush=True)
        return None, []


def read_page(img):
    """(page, problem): what page_reader finds on the picture. Without it the
    notes are still right, but hairpins and the places of the words are
    missing, so the app is told why."""
    try:
        return page_reader.read_page(img), None
    except page_reader.NotInstalled:
        return None, 'run music-sheet-player/server/install-mac.sh once on the computer'
    except Exception as e:  # noqa: BLE001  (the notes matter more)
        print('page reader failed: %s' % e, flush=True)
        return None, 'the page reader failed, see ~/.scorelens/server.log'


def recognize(data, suffix):
    """The answer for one picture, from the last ones when it was just read."""
    key = hashlib.sha1(data).hexdigest()
    with LOCK:
        if key not in ANSWERS:
            ANSWERS[key] = read_score(data, suffix)
            while len(ANSWERS) > ANSWERS_KEPT:
                ANSWERS.popitem(last=False)
        ANSWERS.move_to_end(key)
        return dict(ANSWERS[key])


def read_score(data, suffix):
    """Reads every page on the picture, one after the other, top to bottom
    and left to right. A page that cannot be read (a cover, a page of text)
    says so in "error"; the others count."""
    import cv2
    import numpy as np
    t0 = time.time()
    picture = cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_COLOR)
    if picture is None:
        raise RuntimeError('this is not a picture')
    found = pages.find_pages(cv2.cvtColor(picture, cv2.COLOR_BGR2GRAY))
    answers = []
    for page in found:
        f = min(1.0, LONGEST / max(page.box[2:]))
        try:
            if len(found) == 1 and f == 1:
                answer = read_one(data, suffix)
            else:
                img = page.cut(picture)
                if f < 1:
                    img = cv2.resize(img, None, fx=f, fy=f, interpolation=cv2.INTER_AREA)
                answer = read_one(cv2.imencode('.png', img)[1].tobytes(), '.png')
        except Exception as e:  # noqa: BLE001
            answer = {'error': str(e)[:300]}
        # box: x, y, width and height on the picture; f: the size it was
        # read at against that, which the answer's places are in.
        answer.update(box=page.box, f=f)
        answers.append(answer)
    if all('error' in a for a in answers):
        raise RuntimeError(answers[0]['error'])
    return {'pages': answers, 'seconds': round(time.time() - t0, 1)}


def read_one(data, suffix):
    """The answer for a picture of one page."""
    global HOMR_RUN
    with tempfile.TemporaryDirectory(prefix='scorelens-') as tmp, ThreadPoolExecutor(1) as pool:
        img = Path(tmp) / ('page' + suffix)
        img.write_bytes(data)
        page = pool.submit(read_page, img)  # beside homr, on one core
        if HOMR_RUN is None:
            HOMR_RUN = Homr()
        try:
            xml = HOMR_RUN(img)
        except Exception as e:  # noqa: BLE001
            raise RuntimeError('homr could not read the page: %s' % e)
        if not xml.exists():
            raise RuntimeError('homr found no music on the page')
        tempo, words = read_words(img)
        result = musicxml_events.to_result(xml.read_text(encoding='utf-8'))
        if tempo:
            result['tempo'] = tempo
        result['words'] = words
        result['page'], problem = page.result()
        if problem:
            result['pageProblem'] = problem
        return result


def blocked_path(raw):
    """True for paths the static file server must not hand out: the server's
    own folder and dot files. Decoded first, so /%73erver/ or //server/ do not
    slip past."""
    path = unquote(raw.split('?', 1)[0].split('#', 1)[0])
    parts = [p for p in path.replace('\\', '/').split('/') if p]
    return bool(parts) and (parts[0] == 'server' or any(p.startswith('.') for p in parts))


def is_current_version(raw):
    """True for /name.js?v=xxxxxxxx when xxxxxxxx starts the file's SHA-1.
    A browser may keep such an answer for good: a changed file gets another
    address."""
    m = re.fullmatch(r'/([\w-]+\.js)\?v=([0-9a-f]{8})', raw)
    if not m:
        return False
    try:
        data = (APP_DIR / m[1]).read_bytes()
    except OSError:
        return False
    return hashlib.sha1(data).hexdigest().startswith(m[2])


class Server(ThreadingHTTPServer):
    # A browser asks for all of the page's files at once. Python lets only 5
    # connections wait by default, and while homr keeps Python busy that is
    # too few: a file can then get lost and the page opens without it.
    request_queue_size = 128


class Handler(SimpleHTTPRequestHandler):
    key = ''
    pin = ''
    fails = {}            # source -> times of its wrong PINs, for the lockout
    all_fails = []        # wrong PINs from every source together
    fail_lock = threading.Lock()
    SOURCE_LIMIT = (10, 900)     # 10 wrong PINs per source in 15 minutes
    TOTAL_LIMIT = (100, 3600)    # 100 wrong PINs from everyone in an hour
    SIGN_OF_LIFE = 8             # seconds, see answer_when_ready

    def __init__(self, *a, **kw):
        super().__init__(*a, directory=str(APP_DIR), **kw)

    def log_message(self, fmt, *args):
        sys.stderr.write('%s %s\n' % (time.strftime('%H:%M:%S'), fmt % args))

    def send_json(self, code, obj, cookie=None):
        body = json.dumps(obj).encode('utf-8')
        self.send_response(code)
        if cookie:
            self.send_header('Set-Cookie', cookie)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        self.wfile.write(body)

    def header_key_ok(self):
        return secrets.compare_digest(self.headers.get('X-ScoreLens-Key', ''), self.key)

    def cookie_key_ok(self):
        try:
            morsel = SimpleCookie(self.headers.get('Cookie', '')).get(COOKIE)
        except Exception:  # noqa: BLE001  (a malformed cookie header)
            return False
        return bool(morsel) and secrets.compare_digest(morsel.value, self.key)

    def authorized(self):
        return self.header_key_ok() or self.cookie_key_ok()

    def key_cookie(self):
        """Set-Cookie value that keeps the key in this browser. Secure when
        the page came over HTTPS (Tailscale Funnel); plain on the home LAN."""
        secure = self.headers.get('X-Forwarded-Proto', '') == 'https' or \
            self.headers.get('Host', '').split(':')[0].endswith('.ts.net')
        return '%s=%s; Max-Age=%d; Path=/; HttpOnly; SameSite=Strict%s' % (
            COOKIE, self.key, COOKIE_DAYS * 86400, '; Secure' if secure else '')

    def end_headers(self):
        # Always serve the newest app files. Those asked for by version are
        # kept by the browser, so the next visit does not need them again.
        if self.command in ('GET', 'HEAD') and is_current_version(self.path):
            self.send_header('Cache-Control', 'public, max-age=31536000, immutable')
        elif not self.path.startswith('/api/'):
            self.send_header('Cache-Control', 'no-cache')
        super().end_headers()

    def source(self):
        """Who is asking. Through Tailscale Funnel/Serve every request comes
        from this Mac, and the real address is the last X-Forwarded-For entry
        (added by Tailscale, so it cannot be faked by the client). IPv6
        addresses are grouped by /64, since one home gets a whole /64."""
        addr = self.client_address[0]
        if addr in ('127.0.0.1', '::1', '::ffff:127.0.0.1'):
            fwd = [a.strip() for a in (self.headers.get('X-Forwarded-For') or '').split(',') if a.strip()]
            if fwd:
                addr = fwd[-1]
        try:
            ip = ipaddress.ip_address(addr.split('%')[0])
        except ValueError:
            return addr
        if ip.version == 6 and not getattr(ip, 'ipv4_mapped', None):
            return str(ipaddress.ip_network('%s/64' % ip, strict=False))
        return str(getattr(ip, 'ipv4_mapped', None) or ip)

    def read_json(self):
        n = int(self.headers.get('Content-Length') or 0)
        if n <= 0 or n > 65536:
            return {}
        try:
            body = json.loads(self.rfile.read(n))
        except ValueError:
            return {}
        return body if isinstance(body, dict) else {}

    def login(self):
        """POST /api/login {"pin"} -> {"key"}, and the key cookie. A source
        that gets the PIN wrong 10 times within 15 minutes is refused until
        its window passes, so a stranger guessing cannot lock out everyone
        else. A guesser using many addresses still hits the overall cap of
        100 wrong PINs an hour."""
        body = self.read_json()
        now = time.time()
        src = self.source()
        with Handler.fail_lock:
            for k in list(Handler.fails):
                Handler.fails[k] = [t for t in Handler.fails[k] if now - t < Handler.SOURCE_LIMIT[1]]
                if not Handler.fails[k]:
                    del Handler.fails[k]
            Handler.all_fails[:] = [t for t in Handler.all_fails if now - t < Handler.TOTAL_LIMIT[1]]
            if len(Handler.fails.get(src, [])) >= Handler.SOURCE_LIMIT[0]:
                return self.send_json(429, {'ok': False, 'error': 'Too many wrong PINs; try again in 15 minutes'})
            if len(Handler.all_fails) >= Handler.TOTAL_LIMIT[0]:
                return self.send_json(429, {'ok': False, 'error': 'Too many wrong PINs; try again later'})
            pin = re.sub(r'\D', '', str(body.get('pin') or ''))
            if self.pin and secrets.compare_digest(pin, self.pin):
                Handler.fails.pop(src, None)
                return self.send_json(200, {'ok': True, 'key': self.key}, self.key_cookie())
            Handler.fails.setdefault(src, []).append(now)
            Handler.all_fails.append(now)
        sys.stderr.write('%s wrong PIN from %s\n' % (time.strftime('%H:%M:%S'), src))
        time.sleep(1)
        return self.send_json(403, {'ok': False, 'error': 'pin'})

    def do_GET(self):
        if self.path.startswith('/api/health'):
            if not self.authorized():
                return self.send_json(401, {'ok': False, 'error': 'key'})
            # Renew the cookie whenever the app shows the key itself.
            cookie = self.key_cookie() if self.header_key_ok() else None
            return self.send_json(200, {'ok': True, 'engine': 'homr'}, cookie)
        if blocked_path(self.path):
            return self.send_json(404, {'error': 'not found'})
        return super().do_GET()

    def do_POST(self):
        if self.path.split('?', 1)[0] == '/api/login':
            return self.login()
        if not self.path.startswith('/api/recognize'):
            return self.send_json(404, {'error': 'not found'})
        if not self.authorized():
            return self.send_json(401, {'ok': False, 'error': 'key'})
        n = int(self.headers.get('Content-Length') or 0)
        if n <= 0 or n > MAX_BYTES:
            return self.send_json(413, {'ok': False, 'error': 'image too large or empty'})
        data = self.rfile.read(n)
        ctype = self.headers.get('Content-Type', '')
        suffix = '.png' if 'png' in ctype else '.jpg'
        self.answer_when_ready(lambda: dict(recognize(data, suffix), ok=True))

    def answer_when_ready(self, work):
        """Several pages take a minute or more, and a phone gives up on a
        connection that is silent for so long. So the answer begins at once
        and a space goes out every few seconds; JSON may start with spaces.
        (Its end is the end of the connection: HTTP/1.0.)"""
        self.send_response(200)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        with ThreadPoolExecutor(1) as pool:
            job = pool.submit(work)
            while not wait([job], timeout=self.SIGN_OF_LIFE).done:
                self.wfile.write(b' ')
                self.wfile.flush()
            try:
                result = job.result()
            except Exception as e:  # noqa: BLE001  (report, keep serving)
                result = {'ok': False, 'error': str(e)[:300]}
            self.wfile.write(json.dumps(result).encode('utf-8'))


def warm_up():
    global HOMR_RUN
    with LOCK:
        if HOMR_RUN is None:
            HOMR_RUN = Homr()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--port', type=int, default=8765)
    ap.add_argument('--host', default='0.0.0.0')
    args = ap.parse_args()
    Handler.key = load_key()
    Handler.pin = load_pin()
    # Load the models now, so the first page is not slow.
    threading.Thread(target=warm_up, daemon=True).start()
    print('ScoreLens server on port %d (homr: %s)' % (args.port, HOMR), flush=True)
    print('Open once with:  http://localhost:%d/#key=%s' % (args.port, Handler.key), flush=True)
    print('Or type this PIN on the page:  %s' % Handler.pin, flush=True)
    Server((args.host, args.port), Handler).serve_forever()


if __name__ == '__main__':
    main()
