import contextvars
import re
import uuid

_request_id: contextvars.ContextVar[str | None] = contextvars.ContextVar("request_id", default=None)
_SAFE_ID = re.compile(r"^[A-Za-z0-9\-]{8,64}$")


def get_current_request_id() -> str | None:
    return _request_id.get()


class RequestIDMiddleware:
    """Assigns a request ID (accepting a well-formed incoming X-Request-ID) for log correlation."""

    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        incoming = request.META.get("HTTP_X_REQUEST_ID", "")
        request_id = incoming if _SAFE_ID.match(incoming) else uuid.uuid4().hex
        token = _request_id.set(request_id)
        request.request_id = request_id
        try:
            response = self.get_response(request)
        finally:
            _request_id.reset(token)
        response["X-Request-ID"] = request_id
        return response


class SecurityHeadersMiddleware:
    """Strict headers for API responses. The interactive API docs page needs scripts, so it
    gets a narrower policy instead of none."""

    API_CSP = "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"
    DOCS_CSP = (
        "default-src 'self'; script-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net; "
        "style-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net; img-src 'self' data: https://cdn.jsdelivr.net; "
        "frame-ancestors 'none'"
    )

    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        response = self.get_response(request)
        path = request.path
        if path.startswith("/api/v1/docs") or path.startswith("/django-admin"):
            response.setdefault("Content-Security-Policy", self.DOCS_CSP)
        else:
            response.setdefault("Content-Security-Policy", self.API_CSP)
        response.setdefault("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=()")
        response.setdefault("Cross-Origin-Opener-Policy", "same-origin")
        if path.startswith("/api/"):
            response.setdefault("Cache-Control", "no-store")
        return response


class MaintenanceModeMiddleware:
    """While `platform.maintenance_mode` is on, member API calls get 503 `maintenance`.
    Sign-in (so admins can reach the dashboard), admin APIs, public reference data and content,
    health checks and payment-provider webhooks keep working (Phase 5)."""

    ALLOWED_PREFIXES = (
        "/api/v1/auth/",
        "/api/v1/admin/",
        "/api/v1/reference/",
        "/api/v1/cms/",
        "/api/v1/i18n/",
        "/api/v1/payments/webhooks/",
        "/api/v1/schema/",
        "/api/v1/docs/",
    )

    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        path = request.path
        if path.startswith("/api/v1/") and not path.startswith(self.ALLOWED_PREFIXES):
            from core import platform_settings as ps

            if ps.get("platform.maintenance_mode"):
                return self._maintenance(request)
        return self.get_response(request)

    @staticmethod
    def _maintenance(request):
        from django.http import JsonResponse
        from django.utils import translation
        from django.utils.translation import gettext as _

        from core import platform_settings as ps

        lang = (translation.get_language() or "en")[:2]
        custom = ps.get(f"platform.maintenance_message_{'ml' if lang == 'ml' else 'en'}")
        message = custom or _("THUDAKKAM is undergoing maintenance. Please try again soon.")
        return JsonResponse(
            {"success": False, "message": message, "error": {"code": "maintenance", "details": {}}},
            status=503,
            headers={"Retry-After": "600"},
        )
