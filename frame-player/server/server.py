"""Frame Studio server: turns a video (YouTube link or upload) into JPEG frames
plus one audio file, keeps a library of them, and serves the player.

    python server.py [--port 8766]

GET    /                          the player (frame-player/index.html and its files)
GET    /api/health                {"ok": true, "ffmpeg": ..., "ytdlp": ...}
GET    /api/videos                {"videos": [meta, ...]}   newest first
GET    /api/videos/<id>           meta (status, progress, fps, frames, ...)
POST   /api/videos                JSON {"url", "fps", "height"}: download and process
POST   /api/upload?name=&fps=&height=   body = the video file: process it
POST   /api/videos/<id>/cancel    stop a queued or running job
POST   /api/videos/<id>/position  {"t": seconds}: where playback stopped
DELETE /api/videos/<id>           delete the video and all its frames
GET    /media/<id>/chunk?from=0&n=30[&v=lite|mid][&step=2]  many frames in one response (see send_chunk)
GET    /media/<id>/frames/000001.jpg, /media/<id>/{lite,mid}/000001.jpg, /media/<id>/audio.m4a, /media/<id>/thumb.jpg

Every /api and /media request needs the key, in the X-Frame-Key header or as
?k=<key>. The key is made on first start and kept in ~/.framestudio/key; open
the player once as <url>/#key=<key> and it remembers it, or type the 8-digit
PIN from ~/.framestudio/pin on the page (POST /api/login trades it for the key).
"""
import argparse
import ipaddress
import json
import os
import re
import secrets
import shutil
import signal
import socket
import struct
import subprocess
import sys
import threading
import time
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from pathlib import Path
from urllib.parse import urlparse, parse_qs, unquote, quote

APP_DIR = Path(__file__).resolve().parent.parent
STATE_DIR = Path(os.environ.get('FRAMESTUDIO_HOME') or (Path.home() / '.framestudio'))
VIDEOS = STATE_DIR / 'videos'
MAX_UPLOAD = 64 * 1024 ** 3
FPS_CHOICES = (0, 12, 15, 24, 25, 30, 48, 50, 60)   # 0 = the video's own rate
HEIGHT_CHOICES = (0, 360, 480, 720, 1080)            # 0 = the video's own size
ID_RE = re.compile(r'^[a-f0-9]{12}$')
FRAME_RE = re.compile(r'^\d{6}\.jpg$')
# Uploads must be ordinary video files. Playlists and lists of other files
# (HLS, concat, ...) could make ffmpeg read other files on this Mac.
VIDEO_EXTS = ('.mp4', '.m4v', '.mov', '.mkv', '.webm', '.avi', '.ts', '.mts', '.m2ts',
              '.flv', '.wmv', '.mpg', '.mpeg', '.3gp', '.ogv')
SAFE_FORMATS = ('mov', 'mp4', 'm4a', '3gp', '3g2', 'mj2', 'matroska', 'webm', 'avi', 'mpegts',
                'flv', 'asf', 'mpeg', 'mpegvideo', 'ogg', 'h264', 'hevc')


def tool(name, env):
    """Find ffmpeg / ffprobe / yt-dlp: an override, next to this Python, or on PATH."""
    if os.environ.get(env):
        return os.environ[env]
    here = Path(sys.executable).parent / name
    if here.exists():
        return str(here)
    for d in ('/opt/homebrew/bin', '/usr/local/bin'):
        if (Path(d) / name).exists():
            return str(Path(d) / name)
    return shutil.which(name) or name


FFMPEG = tool('ffmpeg', 'FRAMESTUDIO_FFMPEG')
FFPROBE = tool('ffprobe', 'FRAMESTUDIO_FFPROBE')
YTDLP = tool('yt-dlp', 'FRAMESTUDIO_YTDLP')


def load_key():
    STATE_DIR.mkdir(parents=True, exist_ok=True)
    f = STATE_DIR / 'key'
    if not f.exists():
        f.write_text(secrets.token_urlsafe(18))
        os.chmod(f, 0o600)
    return f.read_text().strip()


def load_pin():
    """A short number for typing on a car screen; trading it for the key is
    rate-limited (see Handler.login)."""
    f = STATE_DIR / 'pin'
    if not f.exists():
        f.write_text('%08d' % secrets.randbelow(10 ** 8))
        os.chmod(f, 0o600)
    return f.read_text().strip()


# ---------------------------------------------------------------- library

META_LOCK = threading.Lock()


def vdir(vid):
    return VIDEOS / vid


def read_meta(vid):
    try:
        return json.loads((vdir(vid) / 'meta.json').read_text())
    except (OSError, ValueError):
        return None


def write_meta(vid, meta):
    with META_LOCK:
        d = vdir(vid)
        if not d.exists():
            return  # deleted meanwhile
        tmp = d / 'meta.json.tmp'
        tmp.write_text(json.dumps(meta, ensure_ascii=False))
        tmp.replace(d / 'meta.json')


def update_meta(vid, **fields):
    meta = read_meta(vid)
    if meta is None:
        return None
    meta.update(fields)
    write_meta(vid, meta)
    return meta


def list_videos():
    out = []
    if VIDEOS.exists():
        for d in VIDEOS.iterdir():
            if ID_RE.match(d.name):
                m = read_meta(d.name)
                if m:
                    out.append(m)
    out.sort(key=lambda m: m.get('created', 0), reverse=True)
    return out


def new_video(**fields):
    vid = secrets.token_hex(6)
    vdir(vid).mkdir(parents=True)
    meta = {
        'id': vid, 'title': '', 'source': '', 'status': 'queued', 'stage': 'Waiting',
        'progress': 0, 'error': '', 'created': time.time(),
        'fps': 0, 'frames': 0, 'width': 0, 'height': 0, 'duration': 0,
        'hasAudio': False, 'audioOffset': 0, 'bytes': 0,
        'requestFps': 0, 'requestHeight': 1080,
    }
    meta.update(fields)
    with META_LOCK:
        (vdir(vid) / 'meta.json').write_text(json.dumps(meta, ensure_ascii=False))
    return meta


def dir_size(d):
    return sum(f.stat().st_size for f in Path(d).rglob('*') if f.is_file())


# ---------------------------------------------------------------- processing

class Cancelled(Exception):
    pass


class Jobs:
    """One job at a time (ffmpeg uses every core); the rest wait in order."""

    def __init__(self):
        self.queue = []
        self.cond = threading.Condition()
        self.current = None      # id being processed
        self.proc = None         # its running subprocess
        self.cancelled = set()

    def start(self):
        threading.Thread(target=self.loop, daemon=True).start()

    def add(self, vid, lite_only=False):
        with self.cond:
            if lite_only:
                vid = ('lite', vid)
            self.queue.append(vid)
            self.cond.notify()

    def cancel(self, vid):
        with self.cond:
            self.cancelled.add(vid)
            self.queue = [q for q in self.queue if q != vid and q != ('lite', vid)]
            if self.current == vid and self.proc and self.proc.poll() is None:
                self.proc.terminate()

    def loop(self):
        while True:
            with self.cond:
                while not self.queue:
                    self.cond.wait()
                vid = self.queue.pop(0)
                lite_only = isinstance(vid, tuple)
                if lite_only:
                    vid = vid[1]
                self.current = vid
            try:
                if lite_only:
                    make_copies(vid, self)
                else:
                    process(vid, self)
            except Cancelled:
                pass
            except Exception as e:  # noqa: BLE001  keep the worker alive
                if lite_only:   # the video itself is still fine
                    print('Smaller copies of %s failed: %s' % (vid, e), flush=True)
                else:
                    update_meta(vid, status='error', stage='Failed', error=str(e)[:500])
            finally:
                with self.cond:
                    self.current = None
                    self.proc = None
                    self.cancelled.discard(vid)

    def run(self, vid, cmd, on_line=None, cwd=None, env=None):
        """Run a command, feeding its output lines to on_line; raise on failure."""
        if vid in self.cancelled:
            raise Cancelled()
        p = subprocess.Popen(cmd, cwd=cwd, env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                             text=True, errors='replace', bufsize=1)
        self.proc = p
        tail = []
        for line in p.stdout:
            line = line.rstrip()
            tail = (tail + [line])[-15:]
            if on_line:
                on_line(line)
        p.wait()
        self.proc = None
        if vid in self.cancelled:
            raise Cancelled()
        if p.returncode != 0:
            raise RuntimeError('\n'.join(l for l in tail if l)[-500:] or 'exit %d' % p.returncode)


def probe(path):
    out = subprocess.run([FFPROBE, '-v', 'error', '-protocol_whitelist', 'file',
                          '-print_format', 'json', '-show_streams', '-show_format', str(path)],
                         capture_output=True, text=True, timeout=120)
    if out.returncode != 0:
        raise RuntimeError('Cannot read this video file: ' + out.stdout[-200:] + out.stderr[-300:])
    info = json.loads(out.stdout)
    streams = info.get('streams', [])

    def pick(kind, prefer_zh=False):
        """The track marked default, else (subtitles) a Chinese one, else the first."""
        found = [s for s in streams if s.get('codec_type') == kind
                 and not (s.get('disposition') or {}).get('attached_pic')]
        for s in found:
            if (s.get('disposition') or {}).get('default'):
                return s
        if prefer_zh:
            for s in found:
                lang = ((s.get('tags') or {}).get('language') or '').lower()
                if lang in ('chi', 'zho', 'zh', 'chs', 'cht', 'cmn', 'yue'):
                    return s
        return found[0] if found else None
    video = pick('video')
    audio = pick('audio')
    sub = pick('subtitle', prefer_zh=True)
    if not video:
        raise RuntimeError('This file has no video picture')
    container = str(info.get('format', {}).get('format_name') or '')

    def rate(s):
        try:
            n, d = (s or '0/1').split('/')
            return float(n) / float(d) if float(d) else 0
        except ValueError:
            return 0
    fps = rate(video.get('avg_frame_rate')) or rate(video.get('r_frame_rate')) or 30
    duration = float(info.get('format', {}).get('duration') or video.get('duration') or 0)

    def start(s):
        try:
            return float(s.get('start_time') or 0)
        except (TypeError, ValueError):
            return 0.0
    try:
        sn, sd = (video.get('sample_aspect_ratio') or '1:1').split(':')
        sar = float(sn) / float(sd) if float(sn) and float(sd) else 1.0
    except ValueError:
        sar = 1.0
    subs = [s for s in streams if s.get('codec_type') == 'subtitle']
    return {
        'fps': fps, 'duration': duration,
        'width': int(video.get('width') or 0), 'height': int(video.get('height') or 0),
        'hasAudio': audio is not None,
        'videoIndex': video['index'], 'audioIndex': audio['index'] if audio else None,
        'sar': sar,
        'hdr': video.get('color_transfer') in ('smpte2084', 'arib-std-b67'),
        # Which subtitle track to burn in: its position among subtitle tracks
        # (for the subtitles filter), its stream index, and whether it is
        # text (drawn by libass) or pictures (overlaid).
        'sub': {'si': subs.index(sub), 'index': sub['index'], 'codec': sub.get('codec_name') or '',
                'lang': (sub.get('tags') or {}).get('language') or ''} if sub else None,
        'videoStart': start(video), 'audioStart': start(audio) if audio else 0.0,
        'container': container,
    }


def check_container(info):
    """Refuse anything that is not a plain video file (see SAFE_FORMATS)."""
    names = [n for n in info.get('container', '').split(',') if n]
    if not names or any(n not in SAFE_FORMATS for n in names):
        raise RuntimeError('This is not a supported video file (%s)' % (info.get('container') or 'unknown'))


def download(vid, url, jobs):
    d = vdir(vid)
    meta = read_meta(vid)
    h = meta.get('requestHeight') or 0
    fmt = ('bv*[height<=%d]+ba/b[height<=%d]/bv*+ba/b' % (h, h)) if h else 'bv*+ba/b'
    if Handler.check_links and not public_host(url):
        raise RuntimeError('Links to home-network or private addresses are not allowed')
    update_meta(vid, status='downloading', stage='Downloading', progress=0)
    pct = re.compile(r'\[download\]\s+([\d.]+)%')
    last = [0.0]

    def on_line(line):
        m = pct.search(line)
        if m:
            p = float(m.group(1))
            if abs(p - last[0]) >= 1 or p >= 100:
                last[0] = p
                update_meta(vid, progress=round(p, 1))
    cmd = [YTDLP, '--no-playlist', '--newline', '--no-colors', '--no-part', '-f', fmt,
           '--merge-output-format', 'mp4', '--write-info-json', '--ffmpeg-location', FFMPEG,
           '-o', 'source.%(ext)s']
    env = None
    if LINK_GUARD:
        cmd += ['--proxy', LINK_GUARD.url]
        # A no_proxy list would let some hosts (often localhost) skip the guard.
        env = {k: v for k, v in os.environ.items() if k.lower() != 'no_proxy'}
    cmd += ['--', url]
    jobs.run(vid, cmd, on_line, cwd=d, env=env)
    try:
        info = json.loads((d / 'source.info.json').read_text())
        update_meta(vid, title=info.get('title') or meta.get('title'))
    except (OSError, ValueError):
        pass
    files = [f for f in d.glob('source.*') if f.suffix not in ('.json', '.part', '.ytdl')]
    if not files:
        raise RuntimeError('Download finished but the video file is missing')
    return max(files, key=lambda f: f.stat().st_size)


TEXT_SUBS = ('subrip', 'srt', 'ass', 'ssa', 'webvtt', 'mov_text', 'text')
PICTURE_SUBS = ('hdmv_pgs_subtitle', 'dvd_subtitle', 'dvb_subtitle', 'xsub')
_FILTERS = {}


def has_filter(name):
    """Whether this ffmpeg build has a filter (zscale and subtitles need extra libraries)."""
    if not _FILTERS:
        try:
            out = subprocess.run([FFMPEG, '-hide_banner', '-filters'], capture_output=True, text=True, timeout=30).stdout
        except (OSError, subprocess.SubprocessError):
            out = ''
        _FILTERS.update({l.split()[1]: True for l in out.splitlines() if len(l.split()) > 2 and '->' in l})
        _FILTERS.setdefault('', True)
    return name in _FILTERS


def extract(vid, src, jobs):
    """Frames at the chosen rate (and size) as JPEGs, audio as AAC in .m4a."""
    d = vdir(vid)
    meta = read_meta(vid)
    info = probe(src)
    check_container(info)
    fps = meta.get('requestFps') or round(info['fps'], 3)
    fps = max(1.0, min(120.0, float(fps)))
    want_h = meta.get('requestHeight') or 0
    out_h = min(want_h, info['height']) if want_h else info['height']
    out_h -= out_h % 2
    frames_dir = d / 'frames'
    if frames_dir.exists():
        shutil.rmtree(frames_dir)
    frames_dir.mkdir()
    # Picture filters, in order: HDR to normal colours, square pixels, frame
    # rate, size. Text subtitles are drawn before resizing, at the source size.
    pre = []
    if info['hdr'] and has_filter('zscale') and has_filter('tonemap'):
        pre.append('zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,tonemap=hable:desat=0,'
                   'zscale=t=bt709:m=bt709:r=tv,format=yuv420p')
    if abs(info['sar'] - 1) > 0.01:
        pre.append('scale=trunc(iw*sar/2)*2:ih,setsar=1')
    post = ['fps=%s' % fps]
    if out_h and out_h != info['height']:
        post.append('scale=-2:%d:flags=lanczos' % out_h)
    sub = info['sub'] if meta.get('burnSubs', True) else None
    v_in = '[0:%d]' % info['videoIndex']
    if sub and sub['codec'] in TEXT_SUBS and has_filter('subtitles'):
        # Run from the video's folder so the file name needs no escaping.
        graph = v_in + ','.join(pre + ['subtitles=%s:si=%d' % (src.name, sub['si'])] + post) + '[v]'
    elif sub and sub['codec'] in PICTURE_SUBS:
        # Picture subtitles (Blu-ray/DVD) are made for the source frame: lay
        # them on first, then correct colours and size.
        graph = v_in + '[0:%d]overlay=(W-w)/2:H-h:eof_action=pass,' % sub['index'] + ','.join(pre + post) + '[v]'
    else:
        sub = None
        graph = v_in + ','.join(pre + post) + '[v]'
    update_meta(vid, status='processing', stage='Splitting frames', progress=0, duration=info['duration'],
                hasAudio=info['hasAudio'], subtitles=(sub['lang'] or 'yes') if sub else '')
    cmd = [FFMPEG, '-hide_banner', '-nostdin', '-y', '-protocol_whitelist', 'file', '-i', src.name,
           '-filter_complex', graph, '-map', '[v]', '-q:v', '5', '-start_number', '1', str(frames_dir / '%06d.jpg')]
    if info['hasAudio']:
        # Stereo AAC: every browser plays it, and 5.1 tracks are folded down.
        cmd += ['-map', '0:%d' % info['audioIndex'], '-vn', '-c:a', 'aac', '-ac', '2', '-b:a', '192k',
                '-movflags', '+faststart', str(d / 'audio.m4a')]
    cmd[3:3] = ['-progress', 'pipe:1', '-nostats']
    total = info['duration'] or 0
    last = [0.0]

    def on_line(line):
        if line.startswith('out_time_us=') and total:
            try:
                p = min(99.0, int(line.split('=')[1]) / 1e6 / total * 100)
            except ValueError:
                return
            if p - last[0] >= 1:
                last[0] = p
                update_meta(vid, progress=round(p, 1))
    jobs.run(vid, cmd, on_line, cwd=str(src.parent))
    count = len([f for f in frames_dir.iterdir() if FRAME_RE.match(f.name)])
    if not count:
        raise RuntimeError('No frames came out')
    # Thumbnail: a frame from about 10% in.
    shutil.copyfile(frames_dir / ('%06d.jpg' % max(1, count // 10)), d / 'thumb.jpg')
    try:
        first = probe(frames_dir / '000001.jpg')
        w, h = first['width'], first['height']
    except (RuntimeError, OSError, ValueError):
        w, h = 0, out_h
    for f in d.glob('source.*'):
        f.unlink()   # the frames and audio are what we keep
    return {
        'fps': fps, 'frames': count, 'width': w or 0, 'height': h or out_h,
        # Audio time t shows frame floor((t - audioOffset) * fps): the frames
        # start at the first video timestamp, the audio at its own.
        'audioOffset': round(info['videoStart'] - info['audioStart'], 4) if info['hasAudio'] else 0,
        'hasAudio': info['hasAudio'] and (d / 'audio.m4a').exists(),
    }


# Smaller copies of the frames for slower connections: (folder, height, JPEG q).
# The player starts with what the connection can carry and replaces frames
# further ahead with better ones as time allows.
COPIES = (('lite', 360, '9'), ('mid', 540, '8'), ('hd', 720, '6'))


def wanted_copies(meta):
    """lite always; the others only when the full frames are clearly bigger."""
    h = meta.get('height') or 0
    return [c for c in COPIES if c[0] == 'lite' or h >= c[1] + 120]


def missing_copies(meta):
    have = meta.get('copies') or {}
    return [c for c in wanted_copies(meta) if c[0] not in have]


def make_copies(vid, jobs):
    meta = read_meta(vid)
    if not meta or not meta.get('frames'):
        return
    d = vdir(vid)
    for name, height, q in missing_copies(meta):
        out = d / name
        if out.exists():
            shutil.rmtree(out)
        out.mkdir()
        h = min(height, meta.get('height') or height)
        h -= h % 2
        cmd = [FFMPEG, '-hide_banner', '-nostdin', '-y', '-loglevel', 'error', '-start_number', '1',
               '-i', str(d / 'frames' / '%06d.jpg'), '-vf', 'scale=-2:%d:flags=bicubic' % h,
               '-q:v', q, '-start_number', '1', str(out / '%06d.jpg')]
        jobs.run(vid, cmd)
        n = len([f for f in out.iterdir() if FRAME_RE.match(f.name)])
        if n != meta['frames']:
            shutil.rmtree(out, ignore_errors=True)
            raise RuntimeError('The %s copy has %d of %d frames' % (name, n, meta['frames']))
        m = read_meta(vid)
        if not m:
            return
        copies = dict(m.get('copies') or {}, **{name: dir_size(out)})
        update_meta(vid, copies=copies, lite='lite' in copies, frameBytes=dir_size(d / 'frames'), bytes=dir_size(d))


def process(vid, jobs):
    meta = read_meta(vid)
    if meta is None:
        return
    d = vdir(vid)
    if meta.get('source', '').startswith('http'):
        src = download(vid, meta['source'], jobs)
    else:
        src = next((f for f in d.glob('source.*') if f.suffix != '.json'), None)
        if not src:
            raise RuntimeError('The uploaded video file is missing')
    t0 = time.time()
    result = extract(vid, src, jobs)
    update_meta(vid, stage='Making smaller copies', progress=99, **result)
    make_copies(vid, jobs)
    update_meta(vid, status='ready', stage='Done', progress=100, error='',
                seconds=round(time.time() - t0, 1), bytes=dir_size(d), frameBytes=dir_size(d / 'frames'))


JOBS = Jobs()


def recover():
    """After a restart, unfinished jobs start again (uploads) or are marked failed."""
    for m in sorted(list_videos(), key=lambda m: m.get('created', 0)):
        if m['status'] == 'uploading':
            update_meta(m['id'], status='error', stage='Failed', error='The server restarted during the upload; please upload again')
        elif m['status'] in ('queued', 'downloading', 'processing'):
            if m.get('source', '').startswith('http') or any(vdir(m['id']).glob('source.*')):
                update_meta(m['id'], status='queued', stage='Waiting', progress=0)
                JOBS.add(m['id'])
            else:
                update_meta(m['id'], status='error', stage='Failed', error='Interrupted by a server restart')
    # Videos made before the smaller copies existed get them, in the background.
    for m in list_videos():
        if m['status'] == 'ready' and missing_copies(m):
            JOBS.add(m['id'], lite_only=True)


# ---------------------------------------------------------------- HTTP

def clean_choice(value, choices, default):
    try:
        v = int(float(value))
    except (TypeError, ValueError):
        return default
    return v if v in choices else default


def valid_url(url):
    try:
        u = urlparse(url)
    except ValueError:
        return False
    return u.scheme in ('http', 'https') and bool(u.netloc)


def public_addrs(host, resolve=socket.getaddrinfo):
    """The addresses a host name resolves to, or None unless every one of them
    is on the public internet (not the home network, not this Mac)."""
    try:
        addrs = sorted({a[4][0] for a in resolve(host, None)})
    except (ValueError, OSError, UnicodeError):
        return None
    if not addrs:
        return None
    for a in addrs:
        try:
            ip = ipaddress.ip_address(a.split('%')[0])
        except ValueError:
            return None
        if getattr(ip, 'ipv4_mapped', None):
            ip = ip.ipv4_mapped
        if not ip.is_global or ip.is_multicast:
            return None
    return addrs


def public_host(url, resolve=socket.getaddrinfo):
    """True when every address the link's host resolves to is on the public
    internet, so a link cannot make this Mac fetch pages from the home network
    (router, printers, other computers) or from itself."""
    try:
        host = urlparse(url).hostname
    except ValueError:
        return False
    return bool(host) and public_addrs(host, resolve) is not None


class LinkGuard:
    """A small HTTP proxy on 127.0.0.1 that yt-dlp must go through. The link
    itself is checked before the download starts, but the site can redirect,
    and yt-dlp fetches more pages and media hosts on its way. Every one of those
    connections passes here: the host is resolved once, refused unless all of
    its addresses are public, and the connection goes to the address that was
    checked (so a name cannot resolve to a public address for the check and to
    a home-network one for the download)."""

    def __init__(self, resolve=socket.getaddrinfo, check=True):
        self.resolve = resolve
        self.check = check
        self.sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        self.sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        self.sock.bind(('127.0.0.1', 0))
        self.sock.listen(64)
        self.port = self.sock.getsockname()[1]
        self.url = 'http://127.0.0.1:%d' % self.port

    def start(self):
        threading.Thread(target=self.serve, daemon=True).start()
        return self

    def serve(self):
        while True:
            try:
                conn, _ = self.sock.accept()
            except OSError:
                return
            threading.Thread(target=self.handle, args=(conn,), daemon=True).start()

    def open(self, host, port):
        if self.check:
            addrs = public_addrs(host, self.resolve)
            if addrs is None:
                return None
        else:
            addrs = [host]
        for a in addrs:
            try:
                return socket.create_connection((a.split('%')[0], port), timeout=30)
            except OSError:
                continue
        return None

    def handle(self, conn):
        upstream = None
        try:
            conn.settimeout(60)
            head = b''
            while b'\r\n\r\n' not in head:
                chunk = conn.recv(65536)
                if not chunk or len(head) > 65536:
                    return
                head += chunk
            line, _, rest = head.partition(b'\r\n')
            method, target, version = line.decode('latin-1').split(' ', 2)
            if method == 'CONNECT':
                host, _, port = target.rpartition(':')
                host = host.strip('[]')
                port = int(port)
                body = rest.split(b'\r\n\r\n', 1)[1]
            else:
                u = urlparse(target)
                if u.scheme != 'http' or not u.hostname:
                    return conn.sendall(b'HTTP/1.1 400 Bad Request\r\nContent-Length: 0\r\n\r\n')
                host, port = u.hostname, u.port or 80
                path = (u.path or '/') + ('?' + u.query if u.query else '')
                headers = [h for h in rest.split(b'\r\n\r\n', 1)[0].split(b'\r\n')
                           if h and not h.lower().startswith((b'proxy-', b'connection:'))]
                body = ('%s %s %s\r\n' % (method, path, version)).encode('latin-1') + \
                    b'\r\n'.join(headers + [b'Connection: close']) + b'\r\n\r\n' + rest.split(b'\r\n\r\n', 1)[1]
            upstream = self.open(host, port)
            if upstream is None:
                msg = b'Links to home-network or private addresses are not allowed'
                return conn.sendall(b'HTTP/1.1 403 Forbidden\r\nContent-Type: text/plain\r\nContent-Length: %d\r\n'
                                    b'Connection: close\r\n\r\n%s' % (len(msg), msg))
            if method == 'CONNECT':
                conn.sendall(b'HTTP/1.1 200 Connection established\r\n\r\n')
            if body:
                upstream.sendall(body)
            self.pipe(conn, upstream)
        except (OSError, ValueError):
            pass
        finally:
            for s in (conn, upstream):
                if s:
                    try:
                        s.close()
                    except OSError:
                        pass

    @staticmethod
    def pipe(a, b):
        def copy(src, dst):
            try:
                while True:
                    data = src.recv(65536)
                    if not data:
                        break
                    dst.sendall(data)
            except OSError:
                pass
            finally:
                try:
                    dst.shutdown(socket.SHUT_WR)
                except OSError:
                    pass
        a.settimeout(300)
        b.settimeout(300)
        t = threading.Thread(target=copy, args=(b, a), daemon=True)
        t.start()
        copy(a, b)
        t.join()


LINK_GUARD = None


def blocked_path(raw):
    """True for paths the static file server must not hand out: the server's
    own folder and dot files. Decoded first, so /%73erver/ or //server/ do not
    slip past."""
    path = unquote(raw.split('?', 1)[0].split('#', 1)[0])
    parts = [p for p in path.replace('\\', '/').split('/') if p]
    return bool(parts) and (parts[0] == 'server' or any(p.startswith('.') for p in parts))


class Handler(SimpleHTTPRequestHandler):
    key = ''
    protocol_version = 'HTTP/1.1'
    # Only the automated tests turn this off (they use made-up links).
    check_links = os.environ.get('FRAMESTUDIO_TEST_ANY_LINK') != '1'

    def public_link(self, url):
        return not self.check_links or public_host(url)

    def __init__(self, *a, **kw):
        super().__init__(*a, directory=str(APP_DIR), **kw)

    def log_message(self, fmt, *args):
        if '/media/' in str(args[0] if args else ''):
            return   # one line per frame is too much
        sys.stderr.write('%s %s\n' % (time.strftime('%H:%M:%S'), fmt % args))

    def send_json(self, code, obj):
        body = json.dumps(obj, ensure_ascii=False).encode('utf-8')
        self.send_response(code)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        self.wfile.write(body)

    def parts(self):
        u = urlparse(self.path)
        return u.path, parse_qs(u.query)

    def authorized(self):
        _, q = self.parts()
        given = self.headers.get('X-Frame-Key') or (q.get('k') or [''])[0]
        return bool(self.key) and secrets.compare_digest(given, self.key)

    def end_headers(self):
        if not self.path.startswith(('/api/', '/media/')):
            self.send_header('Cache-Control', 'no-cache')
        super().end_headers()

    # --- GET
    def do_GET(self):
        path, q = self.parts()
        if path.startswith('/api/') or path.startswith('/media/'):
            if not self.authorized():
                return self.send_json(401, {'ok': False, 'error': 'key'})
            if path == '/api/health':
                return self.send_json(200, {'ok': True, 'ffmpeg': bool(shutil.which(FFMPEG) or Path(FFMPEG).exists()),
                                            'ytdlp': bool(shutil.which(YTDLP) or Path(YTDLP).exists())})
            if path == '/api/videos':
                return self.send_json(200, {'ok': True, 'videos': list_videos()})
            m = re.match(r'^/api/videos/([a-f0-9]{12})$', path)
            if m:
                meta = read_meta(m.group(1))
                if not meta:
                    return self.send_json(404, {'ok': False, 'error': 'not found'})
                return self.send_json(200, dict(meta, ok=True))
            m = re.match(r'^/media/([a-f0-9]{12})/chunk$', path)
            if m:
                return self.send_chunk(m.group(1), q)
            m = re.match(r'^/media/([a-f0-9]{12})/((?:frames|lite|mid|hd)/\d{6}\.jpg|audio\.m4a|thumb\.jpg)$', path)
            if m:
                return self.send_media(vdir(m.group(1)) / m.group(2))
            return self.send_json(404, {'ok': False, 'error': 'not found'})
        if blocked_path(self.path):
            return self.send_json(404, {'error': 'not found'})
        return super().do_GET()

    def send_chunk(self, vid, q):
        """Many frames in one response, so a slow or far connection is not
        held up by one round trip per frame. ?from=<first index, 0-based>&n=<count>.
        Body: count (uint32 BE), then each frame's length (uint32 BE), then
        the JPEGs one after another. &v=lite or &v=mid takes them from a smaller copy.
        &step=2 (or 3) sends only every 2nd (3rd) frame of the range, for links
        too slow even for the smallest copy at the full frame rate."""
        try:
            first = max(0, int((q.get('from') or ['0'])[0]))
            n = max(1, min(240, int((q.get('n') or ['30'])[0])))
            step = max(1, min(4, int((q.get('step') or ['1'])[0])))
        except ValueError:
            return self.send_json(400, {'ok': False, 'error': 'from/n/step'})
        v = (q.get('v') or [''])[0]
        d = vdir(vid) / (v if v in [c[0] for c in COPIES] else 'frames')
        parts = []
        for i in range(first, first + n, step):
            try:
                parts.append((d / ('%06d.jpg' % (i + 1))).read_bytes())
            except OSError:
                break
        if not parts:
            return self.send_json(404, {'ok': False, 'error': 'not found'})
        head = struct.pack('>I', len(parts)) + b''.join(struct.pack('>I', len(p)) for p in parts)
        size = len(head) + sum(len(p) for p in parts)
        self.send_response(200)
        self.send_header('Content-Type', 'application/octet-stream')
        self.send_header('Content-Length', str(size))
        self.send_header('Cache-Control', 'private, max-age=31536000, immutable')
        self.end_headers()
        self.wfile.write(head)
        for p in parts:
            self.wfile.write(p)

    def send_media(self, f):
        try:
            size = f.stat().st_size
        except OSError:
            return self.send_json(404, {'ok': False, 'error': 'not found'})
        ctype = 'image/jpeg' if f.suffix == '.jpg' else 'audio/mp4'
        start, end = 0, size - 1
        rng = self.headers.get('Range')
        m = re.match(r'bytes=(\d*)-(\d*)$', rng or '')
        if m and (m.group(1) or m.group(2)):
            if m.group(1):
                start = int(m.group(1))
                if m.group(2):
                    end = min(int(m.group(2)), size - 1)
            else:
                start = max(0, size - int(m.group(2)))
            if start > end:
                self.send_response(416)
                self.send_header('Content-Range', 'bytes */%d' % size)
                self.send_header('Content-Length', '0')
                self.end_headers()
                return
            self.send_response(206)
            self.send_header('Content-Range', 'bytes %d-%d/%d' % (start, end, size))
        else:
            self.send_response(200)
        self.send_header('Content-Type', ctype)
        self.send_header('Accept-Ranges', 'bytes')
        self.send_header('Content-Length', str(end - start + 1))
        self.send_header('Cache-Control', 'private, max-age=31536000, immutable')
        self.end_headers()
        with open(f, 'rb') as fh:
            fh.seek(start)
            left = end - start + 1
            while left > 0:
                chunk = fh.read(min(1 << 16, left))
                if not chunk:
                    break
                self.wfile.write(chunk)
                left -= len(chunk)

    # --- POST / DELETE
    def read_json(self):
        n = int(self.headers.get('Content-Length') or 0)
        if n <= 0 or n > 65536:
            return {}
        try:
            return json.loads(self.rfile.read(n))
        except ValueError:
            return {}

    pin = ''
    fails = {}            # source -> times of its wrong PINs, for the lockout
    all_fails = []        # wrong PINs from every source together
    fail_lock = threading.Lock()
    SOURCE_LIMIT = (10, 900)     # 10 wrong PINs per source in 15 minutes
    TOTAL_LIMIT = (100, 3600)    # 100 wrong PINs from everyone in an hour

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

    def login(self):
        """POST /api/login {"pin"} -> {"key"}. A source that gets the PIN wrong
        10 times within 15 minutes is refused until its window passes, so a
        stranger guessing cannot lock out everyone else. A guesser using many
        addresses still hits the overall cap of 100 wrong PINs an hour."""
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
                return self.send_json(200, {'ok': True, 'key': self.key})
            Handler.fails.setdefault(src, []).append(now)
            Handler.all_fails.append(now)
        sys.stderr.write('%s wrong PIN from %s\n' % (time.strftime('%H:%M:%S'), src))
        time.sleep(1)
        return self.send_json(403, {'ok': False, 'error': 'pin'})

    def do_POST(self):
        path, q = self.parts()
        if not path.startswith('/api/'):
            return self.send_json(404, {'ok': False, 'error': 'not found'})
        if path == '/api/login':
            return self.login()
        if not self.authorized():
            return self.send_json(401, {'ok': False, 'error': 'key'})
        if path == '/api/videos':
            body = self.read_json()
            url = str(body.get('url') or '').strip()
            if not valid_url(url):
                return self.send_json(400, {'ok': False, 'error': 'Please enter a valid http(s) link'})
            if not self.public_link(url):
                return self.send_json(400, {'ok': False, 'error': 'Links to home-network or private addresses are not allowed'})
            meta = new_video(title=url, source=url,
                             requestFps=clean_choice(body.get('fps'), FPS_CHOICES, 0),
                             requestHeight=clean_choice(body.get('height'), HEIGHT_CHOICES, 1080))
            JOBS.add(meta['id'])
            return self.send_json(200, dict(meta, ok=True))
        if path == '/api/upload':
            n = int(self.headers.get('Content-Length') or 0)
            if n <= 0 or n > MAX_UPLOAD:
                return self.send_json(413, {'ok': False, 'error': 'The file is empty or over 64 GB'})
            free = shutil.disk_usage(VIDEOS).free
            if n * 1.5 + 2 * 1024 ** 3 > free:   # the file, its frames, and some room
                return self.send_json(507, {'ok': False, 'error': 'Not enough free disk space on the server (%.0f GB free)'
                                            % (free / 1024 ** 3)})
            name = unquote((q.get('name') or ['video'])[0])[:200]
            ext = Path(name).suffix.lower() or '.mp4'
            if ext not in VIDEO_EXTS:
                self.close_connection = True   # the file itself is never read
                return self.send_json(400, {'ok': False, 'error': 'Please upload a video file (%s)' % ', '.join(VIDEO_EXTS)})
            meta = new_video(title=Path(name).stem or 'Uploaded video', source='upload:' + name,
                             requestFps=clean_choice((q.get('fps') or [0])[0], FPS_CHOICES, 0),
                             requestHeight=clean_choice((q.get('height') or [1080])[0], HEIGHT_CHOICES, 1080),
                             burnSubs=(q.get('subs') or ['1'])[0] != '0',
                             status='uploading', stage='Uploading')
            dest = vdir(meta['id']) / ('source' + ext)
            left = n
            try:
                with open(dest, 'wb') as f:
                    while left > 0:
                        chunk = self.rfile.read(min(1 << 20, left))
                        if not chunk:
                            raise ConnectionError('upload cut off')
                        f.write(chunk)
                        left -= len(chunk)
            except (OSError, ConnectionError):
                shutil.rmtree(vdir(meta['id']), ignore_errors=True)
                self.close_connection = True
                return
            meta = update_meta(meta['id'], status='queued', stage='Waiting')
            JOBS.add(meta['id'])
            return self.send_json(200, dict(meta, ok=True))
        m = re.match(r'^/api/videos/([a-f0-9]{12})/position$', path)
        if m:
            # Where playback stopped, so any device can continue from there.
            try:
                t = max(0.0, float(self.read_json().get('t') or 0))
            except (TypeError, ValueError):
                return self.send_json(400, {'ok': False, 'error': 't'})
            meta = update_meta(m.group(1), position=round(t, 2), watchedAt=time.time())
            if not meta:
                return self.send_json(404, {'ok': False, 'error': 'not found'})
            return self.send_json(200, {'ok': True})
        m = re.match(r'^/api/videos/([a-f0-9]{12})/cancel$', path)
        if m:
            vid = m.group(1)
            meta = read_meta(vid)
            if not meta:
                return self.send_json(404, {'ok': False, 'error': 'not found'})
            if meta['status'] in ('queued', 'downloading', 'processing'):
                JOBS.cancel(vid)
                meta = update_meta(vid, status='error', stage='Cancelled', error='Cancelled')
            return self.send_json(200, dict(meta, ok=True))
        return self.send_json(404, {'ok': False, 'error': 'not found'})

    def do_DELETE(self):
        path, _ = self.parts()
        if not self.authorized():
            return self.send_json(401, {'ok': False, 'error': 'key'})
        m = re.match(r'^/api/videos/([a-f0-9]{12})$', path)
        if not m or not vdir(m.group(1)).exists():
            return self.send_json(404, {'ok': False, 'error': 'not found'})
        vid = m.group(1)
        JOBS.cancel(vid)
        for _ in range(50):   # let a running ffmpeg let go of the folder
            if JOBS.current != vid:
                break
            time.sleep(0.1)
        with META_LOCK:
            shutil.rmtree(vdir(vid), ignore_errors=True)
        return self.send_json(200, {'ok': True})


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--port', type=int, default=8766)
    ap.add_argument('--host', default='0.0.0.0')
    args = ap.parse_args()
    Handler.key = load_key()
    Handler.pin = load_pin()
    global LINK_GUARD
    LINK_GUARD = LinkGuard(check=Handler.check_links).start()
    VIDEOS.mkdir(parents=True, exist_ok=True)
    JOBS.start()
    recover()
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))
    print('Frame Studio server on port %d (ffmpeg: %s, yt-dlp: %s)' % (args.port, FFMPEG, YTDLP), flush=True)
    print('Videos in %s' % VIDEOS, flush=True)
    print('Open once with:  http://localhost:%d/#key=%s' % (args.port, Handler.key), flush=True)
    print('Or type this PIN on the page:  %s' % Handler.pin, flush=True)
    ThreadingHTTPServer((args.host, args.port), Handler).serve_forever()


if __name__ == '__main__':
    main()
