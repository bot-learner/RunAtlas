"""Small, deterministic checks using only disposable local listeners and synthetic IPs."""
from email.message import Message
import http.client
import os
from pathlib import Path
import tempfile
import threading
import time
import unittest
from unittest.mock import Mock, patch

from runatlas import access
from runatlas.server import make_server
from runatlas.storage import Store


class AccessTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.store = Store(self.root)
        env = patch.dict(os.environ)
        env.start()
        self.addCleanup(env.stop)
        for name in access.OPTIONS:
            os.environ.pop(name, None)

    def start(self, token=""):
        self.server = make_server("127.0.0.1", 0, self.store, token)
        thread = threading.Thread(target=self.server.serve_forever, args=(.02,), daemon=True)
        thread.start()
        self.addCleanup(self.server.server_close)
        self.addCleanup(thread.join)
        self.addCleanup(self.server.shutdown)
        return self.server.guard

    def request(self, path="/api/projects", headers=None, method="GET", data=None):
        conn = http.client.HTTPConnection(*self.server.server_address, timeout=2)
        try:
            conn.request(method, path, data, headers or {})
            response = conn.getresponse()
            response.read()
            return response.status
        finally:
            conn.close()

    def test_remote_bind_requires_authentication(self):
        for token in ("", "short"):
            with self.assertRaisesRegex(ValueError, "Non-loopback"):
                make_server("0.0.0.0", 0, self.store, token)

    def test_proxy_chain_and_spoofing(self):
        headers = Message()
        headers.add_header("X-Forwarded-For", "192.0.2.1")
        headers.add_header("X-Forwarded-For", "198.51.100.2, 192.0.2.33")
        ranges = access.networks("192.0.2.0/24")
        peer = access.address("203.0.113.33")
        self.assertEqual(access.client_ip(peer, headers, ranges), peer)
        self.assertEqual(str(access.client_ip(access.address("192.0.2.3"), headers, ranges)), "198.51.100.2")
        self.assertEqual(access.networks("::ffff:192.0.2.1"), access.networks("192.0.2.1/32"))
        with self.assertRaises(ValueError):
            access.networks("198.51.100.4/24")

    def test_no_anonymous_proxy_or_unknown_host(self):
        self.start()
        self.assertEqual(self.request(), 200)
        self.assertEqual(self.request(headers={"Host": "remote.invalid"}), 403)
        self.assertEqual(self.request(headers={"X-Forwarded-For": "192.0.2.12"}), 403)

    def test_trusted_proxy_blocks_only_real_client(self):
        os.environ.update(RUNATLAS_BLOCKED_IPS="198.51.100.0/24,2001:db8::/48",
                          RUNATLAS_TRUSTED_PROXIES="127.0.0.1")
        self.start(token="test")
        for client, expected in [("192.0.2.10", 200), ("198.51.100.42", 403), ("2001:db8::3", 403),
                                 ("192.0.2.10, 198.51.100.42", 403), ("unknown", 400)]:
            self.assertEqual(self.request(headers={"X-Forwarded-For":client, "Authorization":"Bearer test"}), expected)

    def test_block_first_and_no_network_access_to_controls(self):
        os.environ["RUNATLAS_BLOCKED_IPS"] = "127.0.0.1"
        self.start()
        with patch.object(self.server.accounts, "identify", side_effect=AssertionError("blocked requests cannot query accounts")):
            self.assertEqual(self.request(headers={"X-Forwarded-For":"192.0.2.1"}), 403)

    def test_temporary_auth_block_and_expiry(self):
        os.environ["RUNATLAS_TRUSTED_PROXIES"] = "127.0.0.1"
        guard = self.start("test")
        headers = {"Authorization":"Bearer wrong", "X-Forwarded-For":"192.0.2.42"}
        for _ in range(20):
            self.assertEqual(self.request(headers=headers), 401)
        headers["Authorization"] = "Bearer test"
        self.assertEqual(self.request(headers=headers), 429)
        self.assertEqual(self.request(headers={**headers, "X-Forwarded-For":"192.0.2.43"}), 200)
        with guard.lock:
            guard.clients[access.address("192.0.2.42")].until = time.monotonic() - 1
        self.assertEqual(self.request(headers=headers), 200)

    def test_rate_burst_and_refill(self):
        os.environ["RUNATLAS_RATE_LIMIT"] = "1"
        guard = access.Guard(self.root)
        peer = access.address("192.0.2.3")
        with patch("runatlas.access.time.monotonic", return_value=13) as clock:
            for n in range(3):
                self.assertEqual(guard.accept(n, peer), 0)
                guard.release(n)
            self.assertEqual(guard.accept(4, peer), 429)
            clock.return_value += 1
            self.assertEqual(guard.accept(5, peer), 0)
            guard.release(5)
            self.assertFalse(guard.active)

    def test_cap_and_incomplete_header_deadline(self):
        os.environ["RUNATLAS_MAX_CONNECTIONS"] = "2"
        guard = access.Guard(self.root)
        peer = access.address("192.0.2.42")
        a,b,c = Mock(),Mock(),Mock()
        with patch("runatlas.access.time.monotonic", return_value=10) as clock:
            self.assertEqual(guard.accept(a, peer), 0)
            self.assertEqual(guard.headers(a, peer), 0)
            self.assertEqual(guard.accept(b, peer), 0)
            self.assertEqual(guard.accept(c, access.address("192.0.2.43")), 503)
            clock.return_value += 11
            guard.expire()
            b.shutdown.assert_called_once()
            a.shutdown.assert_not_called()
            guard.release(b)
            self.assertEqual(guard.accept(c, peer), 0)

    def test_limited_uploads_and_logins(self):
        guard = self.start()
        for _ in range(4):
            self.assertTrue(guard.uploads.acquire(False))
            self.assertTrue(guard.logins.acquire(False))
        headers = {"Content-Type":"application/octet-stream"}
        self.assertEqual(self.request("/api/projects/project/runs/run/files?path=example", headers, "POST", b"xyz"),429)
        with patch.object(self.server.accounts, "identify", return_value=(True, None, None)):
            self.assertEqual(self.request("/api/auth/login", {"Content-Type":"application/json"}, "POST", b"{}"),429)
        self.assertEqual(self.request(), 200)

    def test_invalid_config_fails_closed(self):
        for key, value in [("RUNATLAS_BLOCKED_IPS","bad"), ("RUNATLAS_TRUSTED_PROXIES","0.0.0.0/0"),
                           ("RUNATLAS_RATE_LIMIT","0"), ("RUNATLAS_MAX_CONNECTIONS","-2")]:
            with patch.dict(os.environ, {key:value}), self.assertRaises(ValueError):
                access.Guard(self.root)
