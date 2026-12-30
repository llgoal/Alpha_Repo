# python3 -m unittest discover music-sheet-player/server/tests
# server.py: the key check (the header, and the cookie the browser keeps),
# and how the app's own files are served.
import hashlib
import http.client
import json
import sys
import tempfile
import threading
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import server  # noqa: E402

KEY = 'test-key-123'
PIN = '24681357'


class ServerKey(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        server.Handler.key = KEY
        server.Handler.pin = PIN
        server.Handler.log_message = lambda *a: None
        cls.httpd = server.Server(('127.0.0.1', 0), server.Handler)
        cls.port = cls.httpd.server_address[1]
        threading.Thread(target=cls.httpd.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.httpd.shutdown()
        cls.httpd.server_close()

    def get(self, path, headers=None, method='GET', body=None):
        c = http.client.HTTPConnection('127.0.0.1', self.port, timeout=10)
        c.request(method, path, body=body, headers=headers or {})
        r = c.getresponse()
        r.body = r.read()
        c.close()
        return r

    def test_no_key_is_refused(self):
        self.assertEqual(self.get('/api/health').status, 401)
        self.assertEqual(self.get('/api/health', {'X-ScoreLens-Key': 'wrong'}).status, 401)
        self.assertEqual(self.get('/api/recognize', {'Content-Type': 'image/jpeg'}, 'POST', b'x').status, 401)

    def test_header_key_sets_a_lasting_cookie(self):
        r = self.get('/api/health', {'X-ScoreLens-Key': KEY})
        self.assertEqual(r.status, 200)
        cookie = r.getheader('Set-Cookie')
        self.assertIn('scorelens_key=' + KEY, cookie)
        self.assertIn('HttpOnly', cookie)
        self.assertIn('SameSite=Strict', cookie)
        self.assertNotIn('Secure', cookie)  # plain HTTP on the home network

    def test_cookie_is_secure_behind_https(self):
        r = self.get('/api/health', {'X-ScoreLens-Key': KEY, 'Host': 'mac.tail1234.ts.net'})
        self.assertIn('Secure', r.getheader('Set-Cookie'))

    def test_cookie_alone_is_enough(self):
        r = self.get('/api/health', {'Cookie': 'other=1; scorelens_key=' + KEY})
        self.assertEqual(r.status, 200)
        self.assertIsNone(r.getheader('Set-Cookie'))
        self.assertEqual(self.get('/api/health', {'Cookie': 'scorelens_key=nope'}).status, 401)
        self.assertEqual(self.get('/api/health', {'Cookie': '"; garbage ;;='}).status, 401)

    def test_only_the_current_version_of_a_script_is_kept_for_good(self):
        sha = hashlib.sha1((server.APP_DIR / 'player.js').read_bytes()).hexdigest()[:8]
        r = self.get('/player.js?v=' + sha)
        self.assertEqual(r.status, 200)
        self.assertIn('immutable', r.getheader('Cache-Control'))
        for path in ('/', '/player.js', '/player.js?v=00000000', '/player.js?v=%s&copy=1' % sha, '/none.js?v=' + sha):
            self.assertEqual(self.get(path).getheader('Cache-Control'), 'no-cache', path)

    def test_a_picture_asked_for_again_is_not_read_again(self):
        reads = []
        read, server.read_score = server.read_score, lambda data, suffix: reads.append(data) or {'events': [], 'n': len(reads)}
        try:
            server.ANSWERS.clear()
            ask = lambda body: self.get('/api/recognize', {'X-ScoreLens-Key': KEY, 'Content-Type': 'image/jpeg'}, 'POST', body).status
            self.assertEqual([ask(b'one'), ask(b'two'), ask(b'one')], [200, 200, 200])
            self.assertEqual(reads, [b'one', b'two'])
            for i in range(20):
                ask(b'%d' % i)
            self.assertLessEqual(len(server.ANSWERS), server.ANSWERS_KEPT)
        finally:
            server.read_score = read
            server.ANSWERS.clear()

    def test_a_long_reading_shows_signs_of_life(self):
        # A phone gives up on a connection that is silent for a minute.
        def slow(data, suffix):
            server.time.sleep(0.35)
            if data == b'bad':
                raise RuntimeError('no music')
            return {'pages': [1, 2]}
        read, server.read_score = server.read_score, slow
        life, server.Handler.SIGN_OF_LIFE = server.Handler.SIGN_OF_LIFE, 0.1
        try:
            ask = lambda body: self.get('/api/recognize', {'X-ScoreLens-Key': KEY, 'Content-Type': 'image/jpeg'}, 'POST', body).body
            body = ask(b'good')
            self.assertTrue(body.startswith(b'  '), body)
            self.assertEqual(json.loads(body), {'ok': True, 'pages': [1, 2]})
            self.assertEqual(json.loads(ask(b'bad')), {'ok': False, 'error': 'no music'})
        finally:
            server.read_score, server.Handler.SIGN_OF_LIFE = read, life
            server.ANSWERS.clear()

    def test_every_page_of_a_picture_is_read(self):
        try:
            import cv2
            import numpy as np
        except ImportError:
            self.skipTest('OpenCV is not installed')
        picture = np.full((1000, 3000, 3), 255, np.uint8)
        find, one = server.pages.find_pages, server.read_one
        sizes = []

        def read(data, suffix):
            sizes.append(cv2.imdecode(np.frombuffer(data, np.uint8), 0).shape)
            if len(sizes) == 1:
                raise RuntimeError('no staves')
            return {'events': []}
        server.pages.find_pages = lambda gray: [server.pages.Page(0, 0, 400, 1000), server.pages.Page(400, 0, 3000, 1000)]
        server.read_one = read
        try:
            answer = server.read_score(cv2.imencode('.png', picture)[1].tobytes(), '.png')
        finally:
            server.pages.find_pages, server.read_one = find, one
        self.assertEqual(sizes, [(1000, 400), (846, 2200)])
        self.assertEqual(answer['pages'][0], {'error': 'no staves', 'box': [0, 0, 400, 1000], 'f': 1.0})
        self.assertEqual(answer['pages'][1]['box'], [400, 0, 2600, 1000])
        self.assertAlmostEqual(answer['pages'][1]['f'], 2200 / 2600)

    def test_without_the_page_reader_the_app_is_told(self):
        read = server.page_reader.read_page
        try:
            def fail(e):
                def run(img):
                    raise e
                return run
            server.page_reader.read_page = fail(server.page_reader.NotInstalled())
            page, problem = server.read_page('x.png')
            self.assertIsNone(page)
            self.assertIn('install-mac.sh', problem)
            server.page_reader.read_page = fail(RuntimeError('crash'))
            self.assertIsNone(server.read_page('x.png')[0])
        finally:
            server.page_reader.read_page = read

    def test_many_connections_may_wait(self):
        # Python's default of 5 lost files of the page while homr was busy.
        self.assertGreaterEqual(server.Server.request_queue_size, 64)

    def login(self, pin, source='203.0.113.7'):
        # Through Tailscale the request comes from this Mac with the real
        # address in X-Forwarded-For.
        return self.get('/api/login', {'Content-Type': 'application/json', 'X-Forwarded-For': source}, 'POST', json.dumps({'pin': pin}))

    def test_pin_login_sets_the_cookie(self):
        server.Handler.fails.clear()
        server.Handler.all_fails.clear()
        r = self.login(PIN)
        self.assertEqual(r.status, 200)
        self.assertIn('scorelens_key=' + KEY, r.getheader('Set-Cookie'))

    def test_wrong_pins_lock_out_only_their_source(self):
        server.Handler.fails.clear()
        server.Handler.all_fails.clear()
        server.time.sleep, sleep = (lambda s: None), server.time.sleep
        try:
            for _ in range(10):
                self.assertEqual(self.login('00000000', '198.51.100.1').status, 403)
            self.assertEqual(self.login(PIN, '198.51.100.1').status, 429)
            self.assertEqual(self.login(PIN, '198.51.100.2').status, 200)
        finally:
            server.time.sleep = sleep
            server.Handler.fails.clear()
            server.Handler.all_fails.clear()


class Pin(unittest.TestCase):
    def test_takes_frame_studio_pin_else_makes_one(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp = Path(tmp)
            fs = tmp / 'fs-pin'
            fs.write_text('80706050\n')
            self.assertEqual(server.load_pin(tmp / 'a', fs), '80706050')
            self.assertRegex(server.load_pin(tmp / 'b', tmp / 'missing'), r'^\d{8}$')
            # Kept once made, even if Frame Studio's changes later.
            fs.write_text('11112222')
            self.assertEqual(server.load_pin(tmp / 'a', fs), '80706050')


if __name__ == '__main__':
    unittest.main()
