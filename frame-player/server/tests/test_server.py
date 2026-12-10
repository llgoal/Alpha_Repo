"""End-to-end tests of the Frame Studio server with ffmpeg and a stand-in yt-dlp.

    python3 -m unittest discover frame-player/server/tests
"""
import json
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import time
import unittest
import urllib.request
from pathlib import Path

SERVER = Path(__file__).resolve().parent.parent / 'server.py'


def free_port():
    s = socket.socket()
    s.bind(('127.0.0.1', 0))
    port = s.getsockname()[1]
    s.close()
    return port


@unittest.skipUnless(shutil.which('ffmpeg') and shutil.which('ffprobe'), 'needs ffmpeg')
class ServerTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = Path(tempfile.mkdtemp(prefix='framestudio-test-'))
        cls.video = cls.tmp / 'clip.mp4'
        subprocess.run(['ffmpeg', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=854x480:rate=30:duration=2',
                        '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
                        '-c:a', 'aac', '-shortest', str(cls.video)], check=True)
        fake = cls.tmp / 'fake-ytdlp'
        fake.write_text('#!/bin/sh\n'
                        'case "$*" in *fail*) echo "ERROR: Video unavailable"; exit 1;; esac\n'
                        'echo "[download]  40.0%% of 1MiB"\n'
                        'cp "%s" source.mp4\n'
                        'echo \'{"title": "Fake title"}\' > source.info.json\n' % cls.video)
        fake.chmod(0o755)
        cls.port = free_port()
        env = dict(os.environ, FRAMESTUDIO_HOME=str(cls.tmp / 'home'), FRAMESTUDIO_YTDLP=str(fake),
                   FRAMESTUDIO_TEST_ANY_LINK='1')
        cls.proc = subprocess.Popen([sys.executable, str(SERVER), '--port', str(cls.port), '--host', '127.0.0.1'],
                                    env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        for _ in range(50):
            try:
                urllib.request.urlopen('http://127.0.0.1:%d/' % cls.port)
                break
            except OSError:
                time.sleep(0.1)
        cls.key = (cls.tmp / 'home' / 'key').read_text().strip()

    @classmethod
    def tearDownClass(cls):
        cls.proc.terminate()
        cls.proc.wait()
        shutil.rmtree(cls.tmp, ignore_errors=True)

    def req(self, path, data=None, method=None, key=True, raw=False, headers=None):
        headers = dict(headers or {}, **({'X-Frame-Key': self.key} if key else {}))
        if isinstance(data, dict):
            data = json.dumps(data).encode()
            headers['Content-Type'] = 'application/json'
        r = urllib.request.Request('http://127.0.0.1:%d%s' % (self.port, path), data=data, method=method, headers=headers)
        try:
            with urllib.request.urlopen(r) as res:
                body = res.read()
                return res.status, (body if raw else json.loads(body))
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read() or b'{}')

    def wait(self, vid):
        for _ in range(200):
            _, m = self.req('/api/videos/' + vid)
            if m['status'] in ('ready', 'error'):
                return m
            time.sleep(0.1)
        self.fail('job did not finish')

    def test_needs_key(self):
        self.assertEqual(self.req('/api/videos', key=False)[0], 401)

    def test_link_is_downloaded_and_split(self):
        code, m = self.req('/api/videos', {'url': 'https://youtu.be/abc', 'fps': 24, 'height': 360})
        self.assertEqual(code, 200)
        m = self.wait(m['id'])
        self.assertEqual(m['status'], 'ready', m.get('error'))
        self.assertEqual(m['title'], 'Fake title')
        self.assertEqual(m['fps'], 24)
        self.assertEqual(m['frames'], 48)
        self.assertEqual((m['width'], m['height']), (640, 360))
        self.assertTrue(m['hasAudio'])
        code, jpg = self.req('/media/%s/frames/000048.jpg' % m['id'], raw=True)
        self.assertEqual(jpg[:2], b'\xff\xd8')
        code, _ = self.req('/media/%s/audio.m4a?k=%s' % (m['id'], self.key), key=False, raw=True)
        self.assertEqual(code, 200)
        code, chunk = self.req('/media/%s/chunk?from=40&n=30' % m['id'], raw=True)
        import struct
        k = struct.unpack('>I', chunk[:4])[0]
        self.assertEqual(k, 8)   # frames 41..48, the last ones
        first = struct.unpack('>I', chunk[4:8])[0]
        self.assertEqual(chunk[4 + 4 * k:4 + 4 * k + 2], b'\xff\xd8')
        self.assertEqual(len(chunk), 4 + 4 * k + sum(struct.unpack('>%dI' % k, chunk[4:4 + 4 * k])))
        self.assertGreater(first, 0)
        self.assertEqual(set(m['copies']), {'lite'})   # 360p: no mid copy
        code, chunk = self.req('/media/%s/chunk?from=0&n=4&v=lite' % m['id'], raw=True)
        self.assertEqual(struct.unpack('>I', chunk[:4])[0], 4)
        # Every 2nd frame: frames 0, 2, 4 of the range 0..4.
        code, chunk = self.req('/media/%s/chunk?from=0&n=5&v=lite&step=2' % m['id'], raw=True)
        self.assertEqual(struct.unpack('>I', chunk[:4])[0], 3)
        code, jpg = self.req('/media/%s/lite/000001.jpg' % m['id'], raw=True)
        self.assertEqual(jpg[:2], b'\xff\xd8')
        self.assertEqual(self.req('/api/videos/%s/zip' % m['id'])[0], 404)
        self.assertEqual(self.req('/api/videos/%s/position' % m['id'], {'t': 1.25})[0], 200)
        self.assertEqual(self.req('/api/videos/' + m['id'])[1]['position'], 1.25)
        self.assertEqual(self.req('/api/videos/' + m['id'], method='DELETE')[0], 200)
        self.assertEqual(self.req('/api/videos/' + m['id'])[0], 404)

    def test_upload_keeps_own_rate(self):
        code, m = self.req('/api/upload?name=clip.mp4', self.video.read_bytes())
        self.assertEqual(code, 200)
        m = self.wait(m['id'])
        self.assertEqual(m['status'], 'ready', m.get('error'))
        self.assertEqual((m['fps'], m['frames'], m['width'], m['height']), (30, 60, 854, 480))
        self.assertEqual(set(m['copies']), {'lite'})
        code, chunk = self.req('/media/%s/chunk?from=0&n=2&v=mid' % m['id'], raw=True)
        self.assertEqual(code, 404)
        _, lib = self.req('/api/videos')
        self.assertIn(m['id'], [v['id'] for v in lib['videos']])

    def test_mkv_with_subtitles_and_wide_pixels(self):
        srt = self.tmp / 'a.srt'
        srt.write_text('1\n00:00:00,200 --> 00:00:01,500\nHello\n')
        mkv = self.tmp / 'clip.mkv'
        subprocess.run(['ffmpeg', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=720x480:rate=25:duration=2',
                        '-f', 'lavfi', '-i', 'sine=frequency=300:duration=2', '-f', 'lavfi', '-i', 'sine=frequency=600:duration=2',
                        '-i', str(srt), '-map', '0', '-map', '1', '-map', '2', '-map', '3', '-c:v', 'libx264', '-aspect', '16:9',
                        '-c:a', 'ac3', '-disposition:a:0', '0', '-disposition:a:1', 'default', '-c:s', 'srt', str(mkv)], check=True)
        code, m = self.req('/api/upload?name=clip.mkv', mkv.read_bytes())
        self.assertEqual(code, 200)
        m = self.wait(m['id'])
        self.assertEqual(m['status'], 'ready', m.get('error'))
        self.assertEqual((m['frames'], m['height']), (50, 480))
        self.assertAlmostEqual(m['width'] / m['height'], 16 / 9, delta=0.02)   # square pixels
        self.assertTrue(m['hasAudio'])
        libass = 'subtitles' in subprocess.run(['ffmpeg', '-hide_banner', '-filters'], capture_output=True, text=True).stdout
        self.assertEqual(bool(m['subtitles']), libass)

    def test_failed_download_reports_error(self):
        _, m = self.req('/api/videos', {'url': 'https://youtu.be/fail'})
        m = self.wait(m['id'])
        self.assertEqual(m['status'], 'error')
        self.assertIn('Video unavailable', m['error'])

    def test_pin_gives_key(self):
        pin = (self.tmp / 'home' / 'pin').read_text().strip()
        self.assertRegex(pin, r'^\d{8}$')
        code, body = self.req('/api/login', {'pin': pin}, key=False)
        self.assertEqual((code, body.get('key')), (200, self.key))
        self.assertEqual(self.req('/api/login', {'pin': '00000000' if pin != '00000000' else '1'}, key=False)[0], 403)

    def test_wrong_pins_lock_out_only_their_source(self):
        pin = (self.tmp / 'home' / 'pin').read_text().strip()
        wrong = '00000000' if pin != '00000000' else '11111111'
        stranger = {'X-Forwarded-For': '203.0.113.7'}
        for _ in range(10):
            self.assertEqual(self.req('/api/login', {'pin': wrong}, key=False, headers=stranger)[0], 403)
        self.assertEqual(self.req('/api/login', {'pin': pin}, key=False, headers=stranger)[0], 429)
        code, body = self.req('/api/login', {'pin': pin}, key=False, headers={'X-Forwarded-For': '198.51.100.9'})
        self.assertEqual((code, body.get('key')), (200, self.key))

    def test_upload_must_be_a_video_file(self):
        playlist = b'#EXTM3U\n#EXT-X-TARGETDURATION:1\n#EXTINF:1,\nfile:///etc/hosts\n#EXT-X-ENDLIST\n'
        self.assertEqual(self.req('/api/upload?name=x.m3u8', playlist)[0], 400)
        # The same playlist renamed to .mp4 gets in but is refused before ffmpeg reads it.
        code, m = self.req('/api/upload?name=x.mp4', playlist)
        self.assertEqual(code, 200)
        m = self.wait(m['id'])
        self.assertEqual(m['status'], 'error')
        self.assertEqual(m['frames'], 0)

    def test_bad_link_rejected(self):
        self.assertEqual(self.req('/api/videos', {'url': 'notaurl'})[0], 400)


class LinkCheckTest(unittest.TestCase):
    def setUp(self):
        sys.path.insert(0, str(SERVER.parent))
        import server
        self.server = server

    def check(self, url, *addrs):
        fake = lambda host, port: [(0, 0, 0, '', (a, 0)) for a in addrs]
        return self.server.public_host(url, resolve=fake)

    def test_public_and_private_hosts(self):
        self.assertTrue(self.check('https://youtu.be/x', '142.250.80.46'))
        self.assertTrue(self.check('https://youtu.be/x', '2607:f8b0:4004:c1b::5d'))
        for addr in ('192.168.1.1', '10.0.0.5', '172.16.3.4', '127.0.0.1', '100.101.102.103',
                     '169.254.169.254', '::1', 'fe80::1', 'fd00::1', '::ffff:192.168.1.1', '0.0.0.0'):
            self.assertFalse(self.check('http://router/', addr), addr)
        self.assertFalse(self.check('http://mixed/', '142.250.80.46', '192.168.1.1'))
        self.assertFalse(self.check('http:///nohost'))


class PathBlockTest(unittest.TestCase):
    def test_server_folder_and_dot_files_blocked(self):
        sys.path.insert(0, str(SERVER.parent))
        import server
        for p in ('/server/server.py', '//server/server.py', '/%73erver/server.py', '/%2e%2e/x',
                  '/.git/config', '/a/%2egit/config', '/server', '/x/.env?y=1'):
            self.assertTrue(server.blocked_path(p), p)
        for p in ('/', '/index.html', '/app.js?v=2', '/legacy/index.html'):
            self.assertFalse(server.blocked_path(p), p)


class LinkGuardTest(unittest.TestCase):
    """yt-dlp goes through LinkGuard, so a redirect or a later fetch cannot
    reach the home network."""

    @classmethod
    def setUpClass(cls):
        sys.path.insert(0, str(SERVER.parent))
        import server
        import http.server
        cls.server = server

        class Hello(http.server.BaseHTTPRequestHandler):
            def do_GET(self):
                self.send_response(200)
                self.send_header('Content-Length', '5')
                self.end_headers()
                self.wfile.write(b'hello')

            def log_message(self, *a):
                pass
        cls.local = http.server.ThreadingHTTPServer(('127.0.0.1', 0), Hello)
        threading.Thread(target=cls.local.serve_forever, daemon=True).start()
        cls.local_url = 'http://127.0.0.1:%d/' % cls.local.server_address[1]

    @classmethod
    def tearDownClass(cls):
        cls.local.shutdown()

    def fetch(self, guard, url):
        """GET url through the guard (raw socket: urllib skips proxies for 127.0.0.1)."""
        s = socket.create_connection(('127.0.0.1', guard.port), timeout=10)
        s.sendall(('GET %s HTTP/1.1\r\nHost: x\r\n\r\n' % url).encode())
        data = b''
        while True:
            chunk = s.recv(65536)
            if not chunk:
                break
            data += chunk
        s.close()
        head, _, body = data.partition(b'\r\n\r\n')
        return int(head.split()[1]), body

    def test_home_network_refused(self):
        guard = self.server.LinkGuard().start()
        self.assertEqual(self.fetch(guard, self.local_url)[0], 403)

    def test_name_checked_and_connected_by_address(self):
        # A name that resolves to a private address is refused even when the
        # request names it rather than an IP.
        fake = lambda host, port: [(0, 0, 0, '', ('192.168.1.1', 0))]
        guard = self.server.LinkGuard(resolve=fake).start()
        self.assertEqual(self.fetch(guard, 'http://example.test/')[0], 403)

    def test_passes_through_when_allowed(self):
        guard = self.server.LinkGuard(check=False).start()
        self.assertEqual(self.fetch(guard, self.local_url), (200, b'hello'))

    def test_connect_refused_for_private(self):
        guard = self.server.LinkGuard().start()
        s = socket.create_connection(('127.0.0.1', guard.port))
        s.sendall(b'CONNECT 192.168.1.1:443 HTTP/1.1\r\nHost: 192.168.1.1:443\r\n\r\n')
        self.assertIn(b' 403 ', s.recv(1024))
        s.close()


if __name__ == '__main__':
    unittest.main()
