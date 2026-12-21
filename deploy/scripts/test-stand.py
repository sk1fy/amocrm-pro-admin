#!/usr/bin/env python3
import contextlib
import http.client
import importlib.util
import io
import json
import subprocess
import unittest
import uuid
from email.message import Message
from pathlib import Path
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("stand", Path(__file__).with_name("check-stand.py"))
stand = importlib.util.module_from_spec(spec)
spec.loader.exec_module(stand)


class StandTest(unittest.TestCase):
    def setUp(self):
        self.calls = []
        self.logs = []
        self.output = io.StringIO()
        self.status = {}
        self.state = "true"
        self.mutate = lambda lines: lines
        self.lifecycle = []
        self.code = "unauthenticated"
        self.drop_id = False
        self.bad_id = False
        self.ready = "ready"
        self.pages = {"/part/": "Кабинет партнёра Ракурс", "/managers": "Кабинет менеджеров Ракурс",
                      "/core-v1/system/telegram": "Ракурс"}

    def docker(self, args, **options):
        self.assertEqual(args[:3], ["docker", "--host", "unix:///var/run/docker.sock"])
        self.assertEqual(args[-1], "rakurs-test-admin-api")
        self.lifecycle.append(args[3])
        if args[3] == "inspect":
            return subprocess.CompletedProcess(args, 0, self.state)
        self.assertEqual(args[3], "logs")
        self.assertEqual(args[4], "--since")
        raw = b'noise\n{}\n{"msg":"http request","request_id":"other","status":401}\n'
        raw += b"\n".join(json.dumps(x).encode() for x in self.mutate(self.logs))
        return subprocess.CompletedProcess(args, 0, raw)

    def connect(self, host, port=443, timeout=None):
        self.assertIn((host, port), [("127.0.0.1", 8092), ("test-admin.rkrs.ru", 443)])
        self.assertGreater(timeout, 0)
        fixture = self

        class Connection:
            def request(self, method, path, body, headers):
                fixture.calls.append((method, path, headers, body))
                fixture.assertEqual(path == "/ready", port == 8092)
                self.rid = headers["X-Request-ID"]
                self.headers = Message()
                self.route = path.replace("/core-v1/api/", "/api/").replace("/part/api/", "/api/")
                api = self.route.startswith("/api/")
                self.status = fixture.status.get((method, path), 401 if api else 200)
                self.headers["Content-Type"] = "application/json" if api or port == 8092 else "text/html"
                if api or port == 8092:
                    fixture.logs.append(dict(msg="http request", request_id=self.rid,
                                             method=method, route=self.route, status=self.status))

            def getresponse(self):
                if self.status == "timeout":
                    raise TimeoutError("private data")
                return self

            def getheader(self, header):
                return None if fixture.drop_id else self.rid

            def read(self, size):
                if self.route == "/ready":
                    return json.dumps({"status": fixture.ready}).encode()
                if self.route.startswith("/api/"):
                    return json.dumps({"error": {"code": fixture.code, "message": "private data",
                                                 "request_id": "wrong" if fixture.bad_id else self.rid}}).encode()
                return f"<html><title>{fixture.pages[self.route]}</title>".encode()

            def close(self):
                pass

        return Connection()

    def execute(self, extended=True):
        with patch.object(stand.subprocess, "run", self.docker), patch.object(stand.time, "sleep"), \
                patch.object(http.client, "HTTPConnection", self.connect), \
                patch.object(http.client, "HTTPSConnection", self.connect), contextlib.redirect_stdout(self.output):
            return stand.run(extended)

    def test_basic(self):
        self.assertEqual(self.execute(False), 0)
        self.assertEqual([x[1] for x in self.calls], ["/ready", "/part/", "/core-v1/system/telegram", "/managers"])
        self.assertEqual(len(self.logs), 1)

    def test_single_pass(self):
        self.assertEqual(self.execute(), 0)
        self.assertEqual(self.lifecycle, ["inspect", "logs"])
        self.assertEqual(len(self.calls), 10)
        self.assertEqual(len({(v[0], v[1]) for v in self.calls}), 10)
        self.assertEqual(len(self.logs), 7)
        ids = {headers["X-Request-ID"] for _, _, headers, _ in self.calls}
        self.assertEqual(len(ids), 10)
        self.assertEqual(len({rid[:-2] for rid in ids}), 1)
        for rid in ids:
            self.assertEqual(str(uuid.UUID(rid)), rid)
            self.assertTrue(rid.startswith("d1a60001-"))
        for method, _, headers, body in self.calls:
            self.assertFalse({"cookie", "authorization"} & {k.lower() for k in headers})
            if method == "GET":
                self.assertNotIn("Idempotency-Key", headers)
                self.assertIsNone(body)
        method, path, headers, body = self.calls[-1]
        self.assertEqual((method, path), ("POST", "/part/api/v1/partners/telegram"))
        self.assertEqual(headers["Origin"], "https://test-admin.rkrs.ru")
        self.assertEqual(headers["X-Requested-With"], "admin-ui")
        self.assertEqual(uuid.UUID(headers["Idempotency-Key"]).version, 4)
        self.assertNotIn(headers["Idempotency-Key"], self.output.getvalue())
        self.assertEqual(json.loads(body), {"action": "cancel", "id": str(uuid.UUID(int=0))})
        self.assertNotIn("private data", self.output.getvalue())

    def test_fail_closed(self):
        self.state = "false"
        self.assertEqual(self.execute(), 1)
        self.assertFalse(self.calls)

    def test_negative_checks(self):
        for status in (200, 302, 400, 403, 404, 500, "timeout"):
            with self.subTest(status=status):
                self.setUp()
                self.status["GET", "/part/api/v1/partners/telegram"] = status
                self.assertEqual(self.execute(), 1)
                self.assertEqual(len(self.calls), 9)
                self.assertNotIn("private data", self.output.getvalue())

    def test_bad_post_is_not_an_auth_success(self):
        self.status["POST", "/part/api/v1/partners/telegram"] = 400
        self.assertEqual(self.execute(), 1)
        self.assertEqual(len(self.calls), 10)
        self.assertEqual(sum(method == "POST" for method, *_ in self.calls), 1)

    def test_failed_readiness_stops_http(self):
        self.ready = "unavailable"
        self.assertEqual(self.execute(), 1)
        self.assertEqual(len(self.calls), 1)

    def test_wrong_response(self):
        for field, value in (("code", "invalid_argument"), ("drop_id", True), ("bad_id", True)):
            with self.subTest(field=field):
                self.setUp()
                setattr(self, field, value)
                self.assertEqual(self.execute(), 1)

    def test_wrong_app(self):
        self.pages["/part/"] = "Ракурс"
        self.assertEqual(self.execute(False), 1)

    def test_late_log_never_replays_http(self):
        self.mutate = lambda a: a[:-1] if self.lifecycle.count("logs") == 1 else a
        self.assertEqual(self.execute(), 0)
        self.assertEqual(self.lifecycle.count("logs"), 2)
        self.assertEqual(len(self.calls), 10)

    def test_log_mismatch(self):
        for mutate in (lambda a: a[:-1], lambda a: a + [a[0]],
                       lambda a: [dict(a[0], route="unmatched")] + a[1:]):
            self.setUp()
            self.mutate = mutate
            self.assertEqual(self.execute(), 1)
            self.assertEqual(len(self.calls), 10)


if __name__ == "__main__":
    unittest.main()
