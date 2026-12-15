"""Phase 8 — security regression tests (synthetic data only).

* Route sweep: every URL the API exposes, called anonymously and with the wrong role. Anonymous
  callers reach only the public allow-list; candidates never reach admin, guardian or broker
  routes; guardians and brokers never reach candidate routes; an admin without MFA never
  reaches an admin route.
* Production settings refuse unsafe configuration (each guard is exercised).
* Health endpoints answer GET/HEAD only.
* An email/SMS provider failure while sending an OTP gives a 503 with a stable code, withdraws
  the code, and logs neither the destination nor the code.
* The JSON log formatter drops `extra` fields, so personal data passed that way never reaches
  the log.
"""

import json
import logging
import os
import re
import subprocess
import sys
import uuid
from pathlib import Path

import pytest
from cryptography.fernet import Fernet
from django.urls import URLPattern, URLResolver, get_resolver
from rest_framework.test import APIClient

from authentication.models import OTPVerification
from core.logging import JSONFormatter

from .conftest import admin_client, client_for, make_user
from .phase3_helpers import make_guardian

BACKEND = Path(__file__).resolve().parents[2] / "backend"
DENIED = {401, 403, 404, 405}

# Routes an anonymous caller may use, with the reason. Anything else must answer 401/403/404/405.
PUBLIC = {
    r"^/healthz$": "liveness probe",
    r"^/readyz$": "readiness probe",
    r"^/api/v1/auth/(config|login|login/resend|login/verify|register|send-otp|verify-otp|refresh)/$": "sign-in steps",
    r"^/api/v1/auth/password/reset/(request/)?$": "password recovery",
    r"^/api/v1/auth/mfa/(setup|confirm|verify)/$": "admin MFA step (needs the sign-in challenge token)",
    r"^/api/v1/reference/[a-z-]+/$": "public reference lists",
    r"^/api/v1/i18n/[^/]+/$": "public translation strings",
    r"^/api/v1/(schema|docs)/$": "API docs (public in development and tests only; off in production)",
    r"^/api/v1/cms/[^/]+/$": "public CMS pages",
    r"^/api/v1/appeal-link/(check/)?$": "suspended-member appeal (needs the signed link token)",
}


def _walk(patterns, prefix=""):
    for p in patterns:
        if isinstance(p, URLResolver):
            yield from _walk(p.url_patterns, prefix + str(p.pattern))
        elif isinstance(p, URLPattern):
            yield prefix + str(p.pattern)


def _concrete(route: str) -> str:
    route = re.sub(r"<uuid:[^>]+>", str(uuid.uuid4()), route)
    route = re.sub(r"<int:[^>]+>", "1", route)
    route = re.sub(r"<[^>]+>", "x", route)
    return "/" + route.lstrip("^").rstrip("$")


def _routes():
    return sorted({_concrete(r) for r in _walk(get_resolver().url_patterns)})


def _is_public(path: str) -> bool:
    return any(re.match(rx, path) for rx in PUBLIC)


def _leaks(client, paths, methods=("get", "post", "patch", "delete")):
    out = []
    for path in paths:
        for method in methods:
            res = getattr(client, method)(path, {}, format="json")
            if res.status_code not in DENIED:
                out.append(f"{method.upper()} {path} -> {res.status_code}")
    return out


@pytest.mark.django_db
def test_sweep_covers_the_api():
    routes = _routes()
    assert len(routes) > 200
    assert any(r.startswith("/api/v1/admin/") for r in routes)


@pytest.mark.django_db
def test_anonymous_callers_reach_only_public_routes():
    private = [p for p in _routes() if not _is_public(p)]
    assert _leaks(APIClient(), private, ("get", "post", "put", "patch", "delete")) == []


@pytest.mark.django_db
def test_candidates_never_reach_admin_guardian_or_broker_routes():
    cand = client_for(make_user("candidate"))
    paths = [
        p for p in _routes() if p.startswith(("/api/v1/admin/", "/api/v1/guardians/", "/api/v1/brokers/"))
    ]
    # The candidate side of family and broker links lives under /candidate/; nothing under
    # /guardians/ or /brokers/ is for candidates.
    assert _leaks(cand, paths) == []


@pytest.mark.django_db
def test_guardians_and_brokers_never_reach_candidate_or_admin_routes():
    paths = [p for p in _routes() if p.startswith(("/api/v1/candidate/", "/api/v1/admin/"))]
    assert _leaks(client_for(make_guardian()), paths) == []
    assert _leaks(client_for(make_user("broker_owner")), paths) == []


@pytest.mark.django_db
def test_admin_routes_require_mfa():
    no_mfa = client_for(make_user("super_admin"))  # password + OTP, no MFA
    paths = [p for p in _routes() if p.startswith("/api/v1/admin/")]
    assert _leaks(no_mfa, paths, ("get", "post")) == []
    # A privileged account's token without the MFA factor is refused outright.
    assert no_mfa.get("/api/v1/admin/dashboard/").status_code in (401, 403)
    _u, with_mfa = admin_client("super_admin")
    assert with_mfa.get("/api/v1/admin/dashboard/").status_code == 200


# ------------------------------------------------------------------ production settings

GOOD_ENV = {
    "DJANGO_SECRET_KEY": "p8-" + "s" * 60,
    "DJANGO_DEBUG": "false",
    "DJANGO_ALLOWED_HOSTS": "api.example.test",
    "OTP_HMAC_KEY": "p8-" + "h" * 40,
    "JWT_SIGNING_KEY": "p8-" + "j" * 60,
    "FIELD_ENCRYPTION_KEY": Fernet.generate_key().decode(),
    "EMAIL_BACKEND": "django.core.mail.backends.smtp.EmailBackend",
    "SMS_PROVIDER": "synthetic-sms",
    "REDIS_URL": "redis://synthetic-redis:6379/0",
    "PAYMENT_PROVIDER": "",
    "PAYMENTS_ALLOW_SANDBOX": "false",
    "AWS_PROFILE_MEDIA_BUCKET": "synthetic-media",
    "AWS_IDENTITY_DOCS_BUCKET": "synthetic-identity",
}


def _load_prod(**changes) -> str:
    env = {k: v for k, v in os.environ.items() if not k.startswith(("DJANGO_", "EMAIL_", "SMS_", "PAYMENT"))}
    env.update(GOOD_ENV)
    env.update(changes)
    res = subprocess.run(
        [sys.executable, "-c", "import config.settings.prod"],
        cwd=BACKEND,
        env=env,
        capture_output=True,
        text=True,
        timeout=60,
    )
    return res.stderr if res.returncode else "STARTED"


@pytest.mark.parametrize(
    "changes, message",
    [
        ({"DJANGO_DEBUG": "true"}, "DJANGO_DEBUG must be false"),
        ({"DJANGO_SECRET_KEY": "change-me"}, "DJANGO_SECRET_KEY is missing or weak"),
        ({"DJANGO_ALLOWED_HOSTS": "*"}, "DJANGO_ALLOWED_HOSTS must list explicit hosts"),
        ({"SMS_PROVIDER": "console"}, "console SMS provider is for development only"),
        ({"EMAIL_BACKEND": "django.core.mail.backends.console.EmailBackend"}, "EMAIL_BACKEND must deliver"),
        ({"EMAIL_BACKEND": "django.core.mail.backends.locmem.EmailBackend"}, "EMAIL_BACKEND must deliver"),
        ({"OTP_HMAC_KEY": "change-me"}, "OTP_HMAC_KEY is missing or weak"),
        ({"FIELD_ENCRYPTION_KEY": "not-a-fernet-key"}, "FIELD_ENCRYPTION_KEY must be a valid Fernet key"),
        ({"REDIS_URL": ""}, "REDIS_URL is required"),
        ({"DB_POOL_MAX_SIZE": "0"}, "DB_POOL_MAX_SIZE must be at least 1"),
        ({"PAYMENT_PROVIDER": "sandbox"}, "sandbox payment provider"),
        ({"PAYMENTS_ALLOW_SANDBOX": "true"}, "sandbox payment provider"),
        (
            {"AWS_S3_ENDPOINT_URL": "http://abc.storage.supabase.co/storage/v1/s3"},
            "AWS_S3_ENDPOINT_URL must use https",
        ),
        # With every other value safe, production still refuses: no real SMS adapter exists yet.
        ({}, "No SMS adapter is implemented"),
    ],
)
def test_production_settings_refuse_unsafe_configuration(changes, message):
    out = _load_prod(**changes)
    assert "ImproperlyConfigured" in out and message in out, out[-500:]


@pytest.mark.parametrize(
    "changes, expected",
    [
        # Development default: no pool and no persistent connections (P8-D4: under ASGI every
        # worker thread kept its own connection and exhausted the database).
        ({"DB_POOL_MAX_SIZE": "0"}, {"conn_max_age": 0, "pool": None}),
        (
            {"DB_POOL_MAX_SIZE": "7", "DB_POOL_MIN_SIZE": "9", "DB_CONN_MAX_AGE": "60"},
            {"conn_max_age": 0, "pool": {"min_size": 7, "max_size": 7, "timeout": 10}},
        ),
    ],
)
def test_database_pool_settings(changes, expected):
    env = {k: v for k, v in os.environ.items() if not k.startswith(("DB_POOL", "DB_CONN"))}
    env.update(changes, DJANGO_SETTINGS_MODULE="config.settings.dev")
    code = (
        "import json; from config.settings import dev as s; d = s.DATABASES['default'];"
        "print(json.dumps({'conn_max_age': d['CONN_MAX_AGE'], 'pool': d.get('OPTIONS', {}).get('pool')}))"
    )
    res = subprocess.run(
        [sys.executable, "-c", code], cwd=BACKEND, env=env, capture_output=True, text=True, timeout=60
    )
    assert res.returncode == 0, res.stderr[-500:]
    assert json.loads(res.stdout.strip().splitlines()[-1]) == expected


def test_production_sms_allow_list_matches_the_implemented_adapters():
    from notifications.providers import _SMS

    src = (BACKEND / "config/settings/prod.py").read_text()
    listed = re.search(r"PRODUCTION_SMS_PROVIDERS: frozenset\[str\] = frozenset\((.*?)\)", src).group(1)
    listed = set(re.findall(r'"([^"]+)"', listed))
    assert listed == set(_SMS) - {"console"}


# ------------------------------------------------------------------ health endpoints


@pytest.mark.django_db
def test_health_endpoints_answer_get_and_head_only():
    api = APIClient()
    for path in ("/healthz", "/readyz"):
        assert api.get(path).status_code == 200
        assert api.head(path).status_code == 200
        for method in ("post", "put", "patch", "delete"):
            assert getattr(api, method)(path).status_code == 405, (method, path)


@pytest.mark.django_db
def test_readiness_reports_a_cache_failure_without_details(monkeypatch):
    from django.core.cache import cache

    def boom(*_a, **_k):
        raise ConnectionError("synthetic cache outage at 10.0.0.1")

    monkeypatch.setattr(cache, "set", boom)
    res = APIClient().get("/readyz")
    assert res.status_code == 503
    body = res.json()
    assert body == {"status": "degraded", "checks": {"database": "ok", "cache": "error"}}


# ------------------------------------------------------------------ OTP delivery failures


@pytest.mark.django_db
@pytest.mark.parametrize("channel", ["sms", "email"])
def test_otp_delivery_failure_is_a_clean_503(monkeypatch, caplog, channel):
    from authentication import otp
    from notifications import providers

    def fail(*_a, **_k):
        raise OSError("synthetic provider outage")

    monkeypatch.setattr(providers, "send_email", fail)
    monkeypatch.setattr(providers.ConsoleSMSProvider, "send", fail)
    destination = "+919000099999" if channel == "sms" else "p8.outage@example.test"
    with caplog.at_level(logging.INFO):
        with pytest.raises(otp.AppError) as err:
            otp.issue_otp(destination, "login", channel=channel)
    assert err.value.status_code == 503 and err.value.error_code == "otp_delivery_failed"
    row = OTPVerification.objects.get(destination=destination)
    assert row.consumed_at is not None  # the undelivered code can never be used
    logged = "\n".join(r.getMessage() for r in caplog.records)
    assert "otp delivery failed" in logged and destination not in logged


def _reset_request(identifier):
    res = APIClient().post("/api/v1/auth/password/reset/request/", {"identifier": identifier}, format="json")
    body = res.json()
    body.get("data", {}).pop("dev_codes", None)
    return res.status_code, body


@pytest.mark.django_db
def test_password_reset_request_survives_a_provider_outage(monkeypatch):
    from notifications import providers

    def fail(*_a, **_k):
        raise OSError("synthetic smtp outage")

    user = make_user("candidate")
    monkeypatch.setattr(providers, "send_email", fail)
    monkeypatch.setattr(providers.ConsoleSMSProvider, "send", fail)
    # Same answer as for an unknown account: no server error and no account oracle.
    assert _reset_request(user.phone) == _reset_request("+919000088888")


@pytest.mark.django_db
def test_password_reset_request_never_reveals_whether_an_account_exists():
    user = make_user("candidate")
    for _ in range(3):  # the second request hits the resend cooldown for the real account
        assert _reset_request(user.phone) == _reset_request("+919000088888")
        assert _reset_request(user.email) == _reset_request("nobody.p8@example.test")


# ------------------------------------------------------------------ logging


def test_json_log_formatter_drops_extra_fields():
    record = logging.LogRecord("p8", logging.INFO, __file__, 1, "signed in", None, None)
    record.phone = "+919000000001"
    record.email = "someone@example.test"
    record.request_id = "req-1"
    line = JSONFormatter().format(record)
    data = json.loads(line)
    assert data["msg"] == "signed in" and data["level"] == "INFO"
    assert "+919000000001" not in line and "someone@example.test" not in line


def test_json_log_formatter_keeps_exceptions():
    try:
        raise ValueError("synthetic")
    except ValueError:
        record = logging.LogRecord("p8", logging.ERROR, __file__, 1, "failed", None, sys.exc_info())
    data = json.loads(JSONFormatter().format(record))
    assert "ValueError" in data.get("exc", "")


# ------------------------------------------------------------------ delegated access entry point


@pytest.mark.django_db
def test_delegation_entry_point_dispatches_and_refuses_unknown_kinds():
    from django.http import Http404

    from core.delegation import authorize_delegate
    from core.exceptions import AppError

    guardian = make_guardian()
    broker = make_user("broker_owner")
    missing = uuid.uuid4()
    for actor, kind in ((guardian, "guardian"), (broker, "broker")):
        # An unknown relationship id is refused by that kind's own access check (no existence oracle).
        with pytest.raises((AppError, Http404)) as err:
            authorize_delegate(actor, missing, "view_profile", kind=kind)
        assert getattr(err.value, "status_code", 404) in (403, 404)
    with pytest.raises(AppError) as err:
        authorize_delegate(guardian, missing, "view_profile", kind="agency")
    assert err.value.status_code == 403 and err.value.error_code == "permission_denied"
