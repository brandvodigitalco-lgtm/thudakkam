"""Fails the build if an API view relies on default permissions or an admin route is not
MFA-gated (SECURITY.md §4). New endpoints must declare permission_classes explicitly."""

import re
import uuid

import pytest
from django.urls import URLPattern, URLResolver, get_resolver
from rest_framework.views import APIView

from authentication.permissions import IsPrivilegedWithMFA

from .conftest import client_for, make_user

PUBLIC_ALLOWED = {
    "/api/v1/auth/config/",
    "/api/v1/auth/send-otp/",
    "/api/v1/auth/verify-otp/",
    "/api/v1/auth/register/",
    "/api/v1/auth/login/",
    "/api/v1/auth/login/verify/",
    "/api/v1/auth/login/resend/",
    "/api/v1/auth/password/reset/request/",
    "/api/v1/auth/password/reset/",
    "/api/v1/auth/mfa/setup/",
    "/api/v1/auth/mfa/confirm/",
    "/api/v1/auth/mfa/verify/",
    "/api/v1/auth/refresh/",
    # Payment provider webhooks: authenticated by the provider signature, not a user session.
    "/api/v1/payments/webhooks/<slug:provider>/",
    # Suspended members cannot sign in: the signed link from the suspension notice is the
    # credential, and it reaches only that one suspension (moderation/appeal_links.py).
    "/api/v1/appeal-link/",
    "/api/v1/appeal-link/check/",
    "/api/v1/schema/",
    "/api/v1/docs/",
}


def _walk(patterns, prefix=""):
    for p in patterns:
        if isinstance(p, URLResolver):
            yield from _walk(p.url_patterns, prefix + str(p.pattern))
        elif isinstance(p, URLPattern):
            yield prefix + str(p.pattern), p.callback


def _api_routes():
    for route, callback in _walk(get_resolver().url_patterns):
        view_class = getattr(callback, "cls", None)
        if route.startswith("api/v1/") and view_class and issubclass(view_class, APIView):
            yield "/" + route, view_class


def _concrete(route: str) -> str:
    route = re.sub(r"<uuid:\w+>", str(uuid.uuid4()), route)
    route = re.sub(r"<slug:kind>", "countries", route)
    route = re.sub(r"<slug:\w+>", "terms", route)
    route = re.sub(r"<(str:)?\w+>", "x", route)
    return route


ROUTES = sorted(_api_routes())
ADMIN_ROUTES = [(r, v) for r, v in ROUTES if r.startswith("/api/v1/admin/")]


def test_routes_discovered():
    assert len(ROUTES) > 30 and len(ADMIN_ROUTES) >= 14


@pytest.mark.parametrize("route,view", ROUTES, ids=[r for r, _ in ROUTES])
def test_every_view_declares_permissions(route, view):
    assert "permission_classes" in {k for cls in view.__mro__ if cls is not APIView for k in vars(cls)}, (
        f"{view.__name__} ({route}) must set permission_classes explicitly"
    )


@pytest.mark.parametrize("route,view", ROUTES, ids=[r for r, _ in ROUTES])
def test_only_listed_routes_are_public(route, view):
    from rest_framework.permissions import AllowAny

    if any(p is AllowAny for p in view.permission_classes):
        reference_or_cms = route.startswith(("/api/v1/reference/", "/api/v1/cms/", "/api/v1/i18n/"))
        assert route in PUBLIC_ALLOWED or reference_or_cms, f"{route} is unexpectedly public"


@pytest.mark.parametrize("route,view", ADMIN_ROUTES, ids=[r for r, _ in ADMIN_ROUTES])
def test_admin_views_require_privileged_mfa(route, view):
    assert all(issubclass(p, IsPrivilegedWithMFA) for p in view.permission_classes), route


def _methods(view):
    return [m for m in ("get", "post", "patch", "delete") if hasattr(view, m)]


@pytest.mark.parametrize("route,view", ADMIN_ROUTES, ids=[r for r, _ in ADMIN_ROUTES])
def test_admin_routes_reject_anonymous_and_non_admins(api, route, view):
    url = _concrete(route)
    candidate = client_for(make_user("candidate"))
    broker = client_for(make_user("broker_owner"))
    for method in _methods(view):
        assert getattr(api, method)(url, {}, format="json").status_code == 401, (method, url)
        assert getattr(candidate, method)(url, {}, format="json").status_code == 403, (method, url)
        assert getattr(broker, method)(url, {}, format="json").status_code == 403, (method, url)
