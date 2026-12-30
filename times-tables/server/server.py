#!/usr/bin/env python3
"""Times Tables sync server.

Keeps one shared copy of the Times Tables Trainer progress, so every phone or
computer that opened the sync link sees the same progress. Standard library
only.

    python3 server.py --port 8767

API (every call needs the header X-Sync-Key: <key>):
    GET  /api/progress            -> {"state": {...} or null}
    POST /api/progress {"state"}  -> {"state": merged}

The server merges what a device sends with what it has (see merge()), so two
devices never overwrite each other's answers. Data lives in
~/.timestables/progress.json, with one backup copy per day in
~/.timestables/backups (the last 60 are kept).
"""
import argparse
import hmac
import json
import os
import re
import secrets
import signal
import sys
import threading
import time
from datetime import date
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

STATE_DIR = Path(os.environ.get('TIMESTABLES_HOME', Path.home() / '.timestables'))
DATA = STATE_DIR / 'progress.json'
BACKUPS = STATE_DIR / 'backups'
KEEP_BACKUPS = 60
MAX_BODY = 2 * 1024 * 1024
DEFAULT_ORIGINS = ['https://llgoal.github.io']

DATE_RE = re.compile(r'^\d{4}-\d{2}-\d{2}$')
FACT_RE = re.compile(r'^\d{1,2}x\d{1,2}$')


def load_key():
    STATE_DIR.mkdir(parents=True, exist_ok=True)
    f = STATE_DIR / 'key'
    if not f.exists():
        f.write_text(secrets.token_urlsafe(24))
        os.chmod(f, 0o600)
    return f.read_text().strip()


# ---------------------------------------------------------------- data

def _int(v, lo, hi, default=0):
    if isinstance(v, bool) or not isinstance(v, (int, float)):
        return default
    v = int(v)
    return v if lo <= v <= hi else default


def sanitize(data):
    """Keep only well-formed values; same rules as sanitize() in app.js."""
    if not isinstance(data, dict):
        return None
    out = {}
    s = data.get('settings') if isinstance(data.get('settings'), dict) else {}
    name = s.get('name')
    out['settings'] = {
        'name': name.strip()[:20] if isinstance(name, str) and name.strip() else 'Brandon',
        'maxFactor': 10 if s.get('maxFactor') == 10 else 12,
        'sound': s.get('sound') is not False,
        'voice': s.get('voice') is True,
    }
    out['settingsT'] = _int(data.get('settingsT'), 0, 10 ** 14)
    out['resetAt'] = _int(data.get('resetAt'), 0, 10 ** 14)
    facts = {}
    for k, f in (data.get('facts') or {}).items() if isinstance(data.get('facts'), dict) else []:
        if not FACT_RE.match(str(k)) or not isinstance(f, dict) or not DATE_RE.match(str(f.get('due', ''))):
            continue
        facts[k] = {
            'box': _int(f.get('box'), 0, 5),
            'due': f['due'],
            'right': _int(f.get('right'), 0, 10 ** 7),
            'wrong': _int(f.get('wrong'), 0, 10 ** 7),
            't': _int(f.get('t'), 0, 10 ** 14),
        }
    out['facts'] = facts
    days = {}
    for k, d in (data.get('days') or {}).items() if isinstance(data.get('days'), dict) else []:
        if DATE_RE.match(str(k)) and isinstance(d, dict):
            days[k] = {'answered': _int(d.get('answered'), 0, 10 ** 7), 'correct': _int(d.get('correct'), 0, 10 ** 7)}
    out['days'] = days
    out['stars'] = _int(data.get('stars'), 0, 10 ** 7)
    out['bestSpeed'] = _int(data.get('bestSpeed'), 0, 10 ** 4)
    lt = data.get('lastTables')
    out['lastTables'] = [t for t in lt if _int(t, 1, 12)] if isinstance(lt, list) else [2, 5, 10]
    return out


def merge(a, b):
    """Combine two progress states; same rules as merge() in app.js.

    - A reset wins over anything older: the side with the newer resetAt is
      kept, and from the other side only facts answered after that reset.
    - Each fact: the copy answered most recently (t) wins.
    - Each day: the larger counts. Stars and best speed: the larger.
    - Settings: the most recently changed.
    """
    if a is None:
        return b
    if b is None:
        return a
    if a['resetAt'] != b['resetAt']:
        new, old = (a, b) if a['resetAt'] > b['resetAt'] else (b, a)
        old = dict(old, facts={k: f for k, f in old['facts'].items() if f['t'] > new['resetAt']},
                   days={}, stars=0, bestSpeed=0, settingsT=0)
        a, b = new, old
    facts = dict(a['facts'])
    for k, f in b['facts'].items():
        g = facts.get(k)
        if g is None or f['t'] > g['t'] or (f['t'] == g['t'] and f['right'] + f['wrong'] > g['right'] + g['wrong']):
            facts[k] = f
    days = dict(a['days'])
    for k, d in b['days'].items():
        e = days.get(k, {'answered': 0, 'correct': 0})
        days[k] = {'answered': max(d['answered'], e['answered']), 'correct': max(d['correct'], e['correct'])}
    newer = b if b['settingsT'] > a['settingsT'] else a
    return {
        'settings': newer['settings'],
        'settingsT': newer['settingsT'],
        'lastTables': newer['lastTables'],
        'resetAt': a['resetAt'],
        'facts': facts,
        'days': days,
        'stars': max(a['stars'], b['stars']),
        'bestSpeed': max(a['bestSpeed'], b['bestSpeed']),
    }


class Store:
    def __init__(self):
        self.lock = threading.Lock()

    def read(self):
        try:
            return sanitize(json.loads(DATA.read_text()))
        except (OSError, ValueError):
            return None

    def write(self, state):
        STATE_DIR.mkdir(parents=True, exist_ok=True)
        if DATA.exists():
            BACKUPS.mkdir(exist_ok=True)
            day = BACKUPS / ('progress-%s.json' % date.today().isoformat())
            if not day.exists():
                day.write_bytes(DATA.read_bytes())
                for old in sorted(BACKUPS.glob('progress-*.json'))[:-KEEP_BACKUPS]:
                    old.unlink()
        tmp = DATA.with_suffix('.tmp')
        tmp.write_text(json.dumps(state, separators=(',', ':')))
        os.replace(tmp, DATA)

    def update(self, incoming):
        with self.lock:
            merged = merge(self.read(), incoming)
            self.write(merged)
            return merged


STORE = Store()


# ---------------------------------------------------------------- http

class Handler(BaseHTTPRequestHandler):
    key = ''
    origins = DEFAULT_ORIGINS
    server_version = 'TimesTablesSync/1'

    def log_message(self, fmt, *args):
        sys.stdout.write('%s %s\n' % (time.strftime('%Y-%m-%d %H:%M:%S'), fmt % args))
        sys.stdout.flush()

    def cors(self):
        origin = self.headers.get('Origin')
        if origin and origin in self.origins:
            self.send_header('Access-Control-Allow-Origin', origin)
            self.send_header('Vary', 'Origin')
            self.send_header('Access-Control-Allow-Headers', 'Content-Type, X-Sync-Key')
            self.send_header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
            self.send_header('Access-Control-Max-Age', '86400')

    def reply(self, code, obj):
        body = json.dumps(obj, separators=(',', ':')).encode()
        self.send_response(code)
        self.cors()
        self.send_header('Content-Type', 'application/json')
        self.send_header('Cache-Control', 'no-store')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def authorized(self):
        given = self.headers.get('X-Sync-Key') or ''
        return bool(self.key) and hmac.compare_digest(given.encode(), self.key.encode())

    def do_OPTIONS(self):
        self.send_response(204)
        self.cors()
        self.send_header('Content-Length', '0')
        self.end_headers()

    def do_GET(self):
        if self.path == '/':
            return self.reply(200, {'app': 'times-tables-sync'})
        if self.path != '/api/progress':
            return self.reply(404, {'error': 'not found'})
        if not self.authorized():
            return self.reply(403, {'error': 'wrong key'})
        with STORE.lock:
            state = STORE.read()
        self.reply(200, {'state': state})

    def do_POST(self):
        if self.path != '/api/progress':
            return self.reply(404, {'error': 'not found'})
        if not self.authorized():
            return self.reply(403, {'error': 'wrong key'})
        try:
            n = int(self.headers.get('Content-Length') or 0)
        except ValueError:
            n = 0
        if n <= 0 or n > MAX_BODY:
            return self.reply(413, {'error': 'bad size'})
        try:
            body = json.loads(self.rfile.read(n))
        except ValueError:
            return self.reply(400, {'error': 'bad json'})
        state = sanitize(body.get('state') if isinstance(body, dict) else None)
        if state is None:
            return self.reply(400, {'error': 'no state'})
        self.reply(200, {'state': STORE.update(state)})


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--port', type=int, default=8767)
    ap.add_argument('--host', default='127.0.0.1')
    ap.add_argument('--allow-origin', action='append', default=[],
                    help='extra web page origin allowed to sync (repeatable)')
    args = ap.parse_args()
    Handler.key = load_key()
    Handler.origins = DEFAULT_ORIGINS + args.allow_origin
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))
    print('Times Tables sync server on %s:%d, data in %s' % (args.host, args.port, DATA), flush=True)
    ThreadingHTTPServer((args.host, args.port), Handler).serve_forever()


if __name__ == '__main__':
    main()
