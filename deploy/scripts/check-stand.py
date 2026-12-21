#!/usr/bin/env python3
"""One pass over the Rakurs test stand. No credentials, redirects or HTTP retries."""
import argparse
import datetime
import http.client
import json
import subprocess
import sys
import time
import uuid
from typing import NamedTuple

HOST = "test-admin.rkrs.ru"
ORIGIN = "https://" + HOST
DOCKER = ("docker", "--host", "unix:///var/run/docker.sock")
CONTAINER = "rakurs-test-admin-api"


class Probe(NamedTuple):
    method: str
    path: str
    route: str = ""  # Empty for HTML served outside Admin API.
    expected: int = 200


READY = Probe("GET", "/ready", "/ready")
PAGES = {
    "/part/": "Кабинет партнёра Ракурс",
    "/core-v1/system/telegram": "Ракурс",
    "/managers": "Кабинет менеджеров Ракурс",
}
BASIC = (READY,) + tuple(Probe("GET", path) for path in PAGES)
AUTH = (
    Probe("GET", "/core-v1/api/v1/me", "/api/v1/me", 401),
    Probe("GET", "/core-v1/api/v1/system/partner-notices", "/api/v1/system/partner-notices", 401),
    Probe("GET", "/api/v1/managers/me", "/api/v1/managers/me", 401),
    Probe("GET", "/part/api/v1/partners/me", "/api/v1/partners/me", 401),
    Probe("GET", "/part/api/v1/partners/telegram", "/api/v1/partners/telegram", 401),
    Probe("POST", "/part/api/v1/partners/telegram", "/api/v1/partners/telegram", 401),
)


def request(probe, request_id):
    headers = {"X-Request-ID": request_id, "User-Agent": "Rakurs-Stand-Check/1"}
    body = None
    if probe.method == "POST":
        headers.update({"Idempotency-Key": str(uuid.uuid4()), "Origin": ORIGIN,
                        "Content-Type": "application/json", "X-Requested-With": "admin-ui"})
        # A nil target is invalid even if an upstream accidentally supplies a session.
        body = json.dumps({"action": "cancel", "id": str(uuid.UUID(int=0))})
    conn = (http.client.HTTPConnection("127.0.0.1", 8092, timeout=8) if probe == READY
            else http.client.HTTPSConnection(HOST, timeout=8))
    try:
        conn.request(probe.method, probe.path, body=body, headers=headers)
        response = conn.getresponse()
        status = response.status
        if status != probe.expected:
            return status, "unexpected_status"
        kind = response.headers.get_content_type()
        if not probe.route:
            page = response.read(8192)
            title = f"<title>{PAGES[probe.path]}</title>".encode()
            valid = kind == "text/html" and b"<html" in page.lower() and title in page
            return status, "ok" if valid else "invalid_page"
        if response.getheader("X-Request-ID") != request_id:
            return status, "wrong_request_id"
        if kind != "application/json":
            return status, "invalid_content_type"
        try:
            raw = response.read(8193)
            if len(raw) > 8192:
                return status, "oversized_json"
            data = json.loads(raw)
        except (ValueError, RecursionError):
            return status, "invalid_json"
        if probe == READY:
            valid = data == {"status": "ready"}
        else:
            error = data.get("error") if isinstance(data, dict) else None
            valid = (isinstance(error, dict) and error.get("code") == "unauthenticated"
                     and error.get("request_id") == request_id)
        return status, "ok" if valid else "invalid_response"
    finally:
        conn.close()


def read_counts(since, expected):
    # Docker splits the application's structured logs between stdout and stderr.
    logs = subprocess.run([*DOCKER, "logs", "--since", since, CONTAINER],
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=15, check=True)
    counts = dict.fromkeys(expected, 0)
    for line in logs.stdout.splitlines():
        try:
            item = json.loads(line)
        except (ValueError, RecursionError):
            continue
        if not isinstance(item, dict) or item.get("msg") != "http request":
            continue
        rid = item.get("request_id")
        if not isinstance(rid, str) or rid not in expected:
            continue
        counts[rid] += 1
        probe = expected[rid]
        if (item.get("method"), item.get("route"), item.get("status")) != (
                probe.method, probe.route, probe.expected):
            print("LOG mismatch", rid)
            return None
    return counts


def check_logs(since, expected):
    # Only repeat the local log read when a line has not arrived yet.
    for delay in (0.25, 0.75, 2):
        time.sleep(delay)
        counts = read_counts(since, expected)
        if counts is None:
            return False
        if all(counts.values()) or max(counts.values()) > 1:
            break
    for rid, count in counts.items():
        if count != 1:
            print("LOG count", rid, count)
    matched = sum(n == 1 for n in counts.values())
    print(f"LOG exact_matches={matched}/{len(expected)}")
    return matched == len(expected)


def run(check_auth):
    # Only run on the stand. Prefix + random run component + per-probe ordinal.
    prefix = "d1a60001" + uuid.uuid4().hex[8:30]
    print("RUN", str(uuid.UUID(hex=prefix + "00")), flush=True)
    try:
        state = subprocess.run(
            [*DOCKER, "inspect", "--type=container", "--format={{.State.Running}}", CONTAINER],
            stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=5, check=True, text=True,
        ).stdout.strip()
        if state != "true":
            print("FAIL stand_container_not_running")
            return 1
    except (OSError, subprocess.SubprocessError):
        print("FAIL stand_container_unavailable")
        return 1

    since = datetime.datetime.now(datetime.timezone.utc).replace(microsecond=0).isoformat()
    expected = {}
    passed = True
    for i, probe in enumerate(BASIC + (AUTH if check_auth else ()), 1):
        rid = str(uuid.UUID(hex=prefix + f"{i:02x}"))
        if probe.route:
            expected[rid] = probe
        try:
            status, result = request(probe, rid)
        except (OSError, http.client.HTTPException) as exc:
            status, result = "-", type(exc).__name__
        print(rid, probe.method, probe.path, status, "expected=" + str(probe.expected), result, flush=True)
        if result != "ok":
            passed = False
            if probe == READY or probe.expected == 401:
                break

    try:
        matched = check_logs(since, expected)
    except (OSError, subprocess.SubprocessError):
        print("FAIL log_unavailable")
        return 1
    print("PASS" if passed and matched else "FAIL")
    return 0 if passed and matched else 1


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("--check-auth", action="store_true", help="also expect six anonymous 401 responses")
    sys.exit(run(parser.parse_args().check_auth))
