"""Tests of the Times Tables sync server.

    python3 -m unittest discover times-tables/server/tests
"""
import json
import os
import socket
import subprocess
import sys
import tempfile
import time
import unittest
import urllib.error
import urllib.request
from pathlib import Path

SERVER = Path(__file__).resolve().parent.parent / 'server.py'
sys.path.insert(0, str(SERVER.parent))
import server as srv  # noqa: E402


def free_port():
    s = socket.socket()
    s.bind(('127.0.0.1', 0))
    port = s.getsockname()[1]
    s.close()
    return port


def fact(box, t, right=1, wrong=0, due='2026-12-30'):
    return {'box': box, 'due': due, 'right': right, 'wrong': wrong, 't': t}


def state(**kw):
    base = {'settings': {'name': 'Brandon'}, 'facts': {}, 'days': {}, 'stars': 0}
    base.update(kw)
    return srv.sanitize(base)


class MergeTest(unittest.TestCase):
    def test_newest_fact_wins_and_counts_take_max(self):
        a = state(facts={'3x7': fact(2, 100), '2x2': fact(5, 50)}, days={'2026-12-30': {'answered': 10, 'correct': 8}}, stars=4)
        b = state(facts={'3x7': fact(1, 200, wrong=1), '4x8': fact(1, 10)}, days={'2026-12-30': {'answered': 3, 'correct': 3}}, stars=6)
        m = srv.merge(a, b)
        self.assertEqual(m['facts']['3x7']['box'], 1)
        self.assertEqual(set(m['facts']), {'3x7', '2x2', '4x8'})
        self.assertEqual(m['days']['2026-12-30'], {'answered': 10, 'correct': 8})
        self.assertEqual(m['stars'], 6)
        self.assertEqual(srv.merge(a, b), srv.merge(b, a))

    def test_newer_reset_wins(self):
        old = state(facts={'3x7': fact(4, 100), '6x8': fact(2, 900)}, stars=20)
        reset = state(resetAt=500, facts={}, stars=0)
        m = srv.merge(old, reset)
        self.assertEqual(list(m['facts']), ['6x8'])   # answered after the reset
        self.assertEqual(m['stars'], 0)
        self.assertEqual(m['resetAt'], 500)

    def test_sanitize_drops_bad_values(self):
        s = srv.sanitize({'facts': {'<b>': fact(1, 1), '3x7': {'box': '<img>', 'due': 'x'}},
                          'days': {'2026-12-30': {'answered': '<script>'}}, 'stars': -3})
        self.assertEqual(s['facts'], {})
        self.assertEqual(s['days']['2026-12-30']['answered'], 0)
        self.assertEqual(s['stars'], 0)


class ServerTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.home = tempfile.TemporaryDirectory()
        cls.port = free_port()
        env = dict(os.environ, TIMESTABLES_HOME=cls.home.name)
        cls.proc = subprocess.Popen([sys.executable, str(SERVER), '--port', str(cls.port)], env=env,
                                    stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        for _ in range(50):
            try:
                urllib.request.urlopen('http://127.0.0.1:%d/' % cls.port, timeout=1)
                break
            except OSError:
                time.sleep(0.1)
        cls.key = (Path(cls.home.name) / 'key').read_text().strip()

    @classmethod
    def tearDownClass(cls):
        cls.proc.terminate()
        cls.proc.wait()
        cls.home.cleanup()

    def call(self, method, body=None, key=None, origin=None):
        req = urllib.request.Request('http://127.0.0.1:%d/api/progress' % self.port, method=method,
                                     data=json.dumps(body).encode() if body is not None else None)
        req.add_header('X-Sync-Key', self.key if key is None else key)
        if body is not None:
            req.add_header('Content-Type', 'application/json')
        if origin:
            req.add_header('Origin', origin)
        with urllib.request.urlopen(req, timeout=5) as r:
            return r.status, dict(r.headers), json.loads(r.read())

    def test_flow(self):
        with self.assertRaises(urllib.error.HTTPError) as e:
            self.call('GET', key='wrong')
        self.assertEqual(e.exception.code, 403)
        _, _, got = self.call('GET')
        self.assertIsNone(got['state'])
        a = {'facts': {'3x7': fact(2, 100)}, 'stars': 3}
        _, _, got = self.call('POST', {'state': a})
        self.assertEqual(got['state']['stars'], 3)
        b = {'facts': {'6x8': fact(1, 200)}, 'stars': 1}
        _, headers, got = self.call('POST', {'state': b}, origin='https://llgoal.github.io')
        self.assertEqual(set(got['state']['facts']), {'3x7', '6x8'})
        self.assertEqual(got['state']['stars'], 3)
        self.assertEqual(headers.get('Access-Control-Allow-Origin'), 'https://llgoal.github.io')
        _, headers, _ = self.call('GET', origin='https://evil.example')
        self.assertNotIn('Access-Control-Allow-Origin', headers)
        self.assertTrue((Path(self.home.name) / 'backups').is_dir())


if __name__ == '__main__':
    unittest.main()
