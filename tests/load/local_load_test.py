#!/usr/bin/env python3
"""Local load test (Phase 8). Standard library only.

Targets a LOCAL development or test stack only: the script refuses any host other than
localhost / 127.0.0.1 / ::1. Load tests against staging or production need the owner's explicit
authorisation and a written test plan (see documentation/DEPLOYMENT_RUNBOOK.md §9); this script is
not that tool.

It signs in one synthetic seed account (seed_dev_data; the console SMS provider returns the code in
`dev_code`), then runs a fixed mix of read requests with N concurrent workers and reports per-route
latency percentiles, throughput and errors. It sends nothing that changes data.

    DEV_SEED_PASSWORD=... python tests/load/local_load_test.py --workers 16 --requests 2000

Exit code 1 when the error rate is above --max-error-rate (default 1 %) or p95 is above --max-p95-ms.
"""

from __future__ import annotations

import argparse
import json
import os
import statistics
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor

LOCAL_HOSTS = {"localhost", "127.0.0.1", "::1"}
ANONYMOUS = ["/healthz", "/readyz", "/api/v1/reference/countries/", "/api/v1/auth/config/"]
SIGNED_IN = [
    "/api/v1/auth/me/",
    "/api/v1/candidate/search/",
    "/api/v1/candidate/interests/",
    "/api/v1/candidate/connections/",
    "/api/v1/candidate/conversations/",
    "/api/v1/candidate/shortlist/",
    "/api/v1/notifications/",
    "/api/v1/billing/",
]


def call(base, path, method="GET", body=None, token=None):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(base + path, data=data, method=method)  # noqa: S310 - local only
    req.add_header("Content-Type", "application/json")
    if token:
        req.add_header("Authorization", f"Bearer {token}")
    start = time.perf_counter()
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:  # noqa: S310 - local only
            payload = resp.read()
            status = resp.status
    except urllib.error.HTTPError as err:
        payload, status = err.read(), err.code
    except (urllib.error.URLError, TimeoutError) as err:
        return 0, (time.perf_counter() - start) * 1000, str(err)
    return status, (time.perf_counter() - start) * 1000, payload


def sign_in(base, identifier, password):
    status, _ms, payload = call(
        base, "/api/v1/auth/login/", "POST", {"identifier": identifier, "password": password}
    )
    if status != 200:
        sys.exit(f"sign-in step 1 failed: HTTP {status}")
    data = json.loads(payload)["data"]
    if not data.get("dev_code"):
        sys.exit("no dev_code: run against a local development stack with the console SMS provider")
    status, _ms, payload = call(
        base, "/api/v1/auth/login/verify/", "POST", {"challenge": data["challenge"], "code": data["dev_code"]}
    )
    if status != 200:
        sys.exit(f"sign-in step 2 failed: HTTP {status}")
    return json.loads(payload)["data"]["tokens"]["access"]


def pct(values, p):
    values = sorted(values)
    return values[min(len(values) - 1, int(round(p / 100 * (len(values) - 1))))]


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--base", default="http://127.0.0.1:8000")
    ap.add_argument("--identifier", default="candidate.one@example.test")
    ap.add_argument("--workers", type=int, default=16)
    ap.add_argument("--requests", type=int, default=2000)
    ap.add_argument("--max-error-rate", type=float, default=0.01)
    ap.add_argument("--max-p95-ms", type=float, default=1000.0)
    ap.add_argument("--out", help="write the JSON summary here")
    args = ap.parse_args()

    host = urllib.parse.urlparse(args.base).hostname
    if host not in LOCAL_HOSTS:
        sys.exit(f"Refusing to load-test {host}: this script targets a local stack only.")
    password = os.environ.get("DEV_SEED_PASSWORD")
    if not password:
        sys.exit("Set DEV_SEED_PASSWORD (the password given to seed_dev_data).")

    token = sign_in(args.base, args.identifier, password)
    plan = [(p, None) for p in ANONYMOUS] + [(p, token) for p in SIGNED_IN]
    timings = defaultdict(list)
    statuses = defaultdict(lambda: defaultdict(int))
    lock = threading.Lock()

    def one(i):
        path, tok = plan[i % len(plan)]
        status, ms, _payload = call(args.base, path, token=tok)
        with lock:
            timings[path].append(ms)
            statuses[path][status] += 1

    started = time.perf_counter()
    with ThreadPoolExecutor(max_workers=args.workers) as pool:
        list(pool.map(one, range(args.requests)))
    elapsed = time.perf_counter() - started

    all_ms = [ms for v in timings.values() for ms in v]
    errors = sum(n for s in statuses.values() for code, n in s.items() if code == 0 or code >= 500)
    unexpected = sum(n for s in statuses.values() for code, n in s.items() if 0 < code < 500 and code != 200)
    summary = {
        "base": args.base,
        "workers": args.workers,
        "requests": args.requests,
        "seconds": round(elapsed, 2),
        "throughput_rps": round(args.requests / elapsed, 1),
        "p50_ms": round(statistics.median(all_ms), 1),
        "p95_ms": round(pct(all_ms, 95), 1),
        "p99_ms": round(pct(all_ms, 99), 1),
        "errors_5xx_or_network": errors,
        "non_200_4xx": unexpected,
        "routes": {
            p: {
                "n": len(v),
                "p50_ms": round(statistics.median(v), 1),
                "p95_ms": round(pct(v, 95), 1),
                "statuses": dict(statuses[p]),
            }
            for p, v in sorted(timings.items())
        },
    }
    text = json.dumps(summary, indent=2)
    print(text)
    if args.out:
        with open(args.out, "w", encoding="utf-8") as fh:
            fh.write(text + "\n")
    failed = errors / args.requests > args.max_error_rate or summary["p95_ms"] > args.max_p95_ms
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
