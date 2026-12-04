"""Envelope, health checks, public reference data, CMS and translations."""

import pytest
from django.core.management import call_command

from core.models import CMSPage, Country, Location, TranslationString


@pytest.fixture
def reference_data(db):
    call_command("seed_reference_data", stdout=open("/dev/null", "w"))


def test_healthz(api):
    assert api.get("/healthz").status_code == 200


def test_readyz_checks_database(api):
    res = api.get("/readyz")
    assert res.status_code == 200


def test_success_envelope_and_security_headers(api):
    res = api.get("/api/v1/auth/config/")
    body = res.json()
    assert set(body) >= {"success", "message", "data"} and body["success"] is True
    assert res.headers["X-Request-ID"]
    assert res.headers["Cache-Control"].startswith("no-store")
    assert "default-src 'none'" in res.headers["Content-Security-Policy"]


def test_validation_error_envelope(api):
    res = api.post("/api/v1/auth/send-otp/", {"purpose": "nope"}, format="json")
    body = res.json()
    assert res.status_code == 400 and body["success"] is False
    assert body["error"]["code"] == "validation_error"
    assert "purpose" in body["error"]["details"]


def test_404_envelope(api):
    res = api.get("/api/v1/cms/pages/does-not-exist/")
    assert res.status_code == 404
    assert res.json()["error"]["code"] == "not_found"


def test_request_id_is_propagated(api):
    res = api.get("/api/v1/auth/config/", HTTP_X_REQUEST_ID="synthetic-request-123")
    assert res.headers["X-Request-ID"] == "synthetic-request-123"


def test_seed_is_idempotent(reference_data):
    before = (Country.objects.count(), Location.objects.count())
    call_command("seed_reference_data", stdout=open("/dev/null", "w"))
    assert (Country.objects.count(), Location.objects.count()) == before
    india = Country.objects.get(iso2="IN")
    assert india.dial_code == "+91" and india.default_currency == "INR" and india.name_ml


def test_countries_list_priority_order_and_malayalam(api, reference_data):
    data = api.get("/api/v1/reference/countries/").json()["data"]
    assert [c["iso2"] for c in data[:3]] == ["IN", "AE", "SA"]
    assert len(data) > 200
    ml = api.get("/api/v1/reference/countries/", HTTP_ACCEPT_LANGUAGE="ml").json()["data"][0]
    assert ml["name"] == "ഇന്ത്യ"


def test_locations_require_country_and_filter_by_parent(api, reference_data):
    assert api.get("/api/v1/reference/locations/").status_code == 400
    states = api.get("/api/v1/reference/locations/?country=IN&parent=none").json()["data"]
    assert len(states) == 36
    kerala = next(s for s in states if s["name_en"] == "Kerala")
    districts = api.get(f"/api/v1/reference/locations/?country=IN&parent={kerala['id']}").json()["data"]
    assert len(districts) == 14


def test_optional_reference_lists_are_public(api, reference_data):
    for kind, n in [("nakshatras", 27), ("rashis", 12), ("religions", 11)]:
        res = api.get(f"/api/v1/reference/{kind}/")
        assert res.status_code == 200 and len(res.json()["data"]) == n


def test_cms_returns_only_published_and_falls_back_to_english(api):
    CMSPage.objects.create(slug="terms", locale="en", title="Terms", body="Draft", status="draft", version=2)
    assert api.get("/api/v1/cms/pages/terms/").status_code == 404
    CMSPage.objects.create(
        slug="terms", locale="en", title="Terms", body="Published", status="published", version=1
    )
    res = api.get("/api/v1/cms/pages/terms/", HTTP_ACCEPT_LANGUAGE="ml")
    assert res.status_code == 200 and res.json()["data"]["body"] == "Published"


def test_translation_namespace(api):
    TranslationString.objects.create(namespace="web", key="hello", value_en="Hello", value_ml="നമസ്കാരം")
    assert api.get("/api/v1/i18n/web/", HTTP_ACCEPT_LANGUAGE="ml").json()["data"]["hello"] == "നമസ്കാരം"
