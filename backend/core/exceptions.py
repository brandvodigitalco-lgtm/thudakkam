"""Stable, machine-readable error codes in the standard envelope (API_SPECIFICATION §1)."""

import logging

from django.core.exceptions import PermissionDenied as DjangoPermissionDenied
from django.http import Http404
from django.utils.translation import gettext_lazy as _
from rest_framework import exceptions, status

logger = logging.getLogger(__name__)


class AppError(exceptions.APIException):
    """Domain error with a stable code. Subclass or instantiate with code/status."""

    status_code = status.HTTP_400_BAD_REQUEST
    default_detail = _("The request could not be completed.")
    default_code = "bad_request"

    def __init__(self, detail=None, code=None, status_code=None, details=None):
        if status_code is not None:
            self.status_code = status_code
        self.details = details
        super().__init__(detail, code)
        self.error_code = code or self.default_code


class Conflict(AppError):
    status_code = status.HTTP_409_CONFLICT
    default_code = "conflict"
    default_detail = _("This conflicts with existing data.")


class Forbidden(AppError):
    status_code = status.HTTP_403_FORBIDDEN
    default_code = "permission_denied"
    default_detail = _("You do not have permission to perform this action.")


class RateLimited(AppError):
    status_code = status.HTTP_429_TOO_MANY_REQUESTS
    default_code = "rate_limited"
    default_detail = _("Too many requests. Please try again later.")

    def __init__(self, detail=None, code=None, retry_after: int | None = None):
        super().__init__(detail, code)
        self.retry_after = retry_after


_DEFAULT_CODES = {
    status.HTTP_400_BAD_REQUEST: "validation_error",
    status.HTTP_401_UNAUTHORIZED: "not_authenticated",
    status.HTTP_403_FORBIDDEN: "permission_denied",
    status.HTTP_404_NOT_FOUND: "not_found",
    status.HTTP_405_METHOD_NOT_ALLOWED: "method_not_allowed",
    status.HTTP_415_UNSUPPORTED_MEDIA_TYPE: "unsupported_media_type",
    status.HTTP_429_TOO_MANY_REQUESTS: "rate_limited",
}


def _error_body(message, code, details=None):
    return {"success": False, "message": str(message), "error": {"code": code, "details": details or {}}}


def envelope_exception_handler(exc, context):
    if isinstance(exc, Http404):
        exc = exceptions.NotFound(_("Not found."))
    elif isinstance(exc, DjangoPermissionDenied):
        exc = exceptions.PermissionDenied()

    from rest_framework.views import exception_handler as drf_exception_handler  # lazy: avoids import cycle

    response = drf_exception_handler(exc, context)
    if response is None:
        logger.exception("Unhandled error", exc_info=exc)
        from rest_framework.response import Response

        return Response(
            _error_body(_("Something went wrong. Please try again."), "server_error"),
            status=status.HTTP_500_INTERNAL_SERVER_ERROR,
        )

    if isinstance(exc, exceptions.ValidationError):
        response.data = _error_body(
            _("Please correct the highlighted fields."), "validation_error", response.data
        )
        return response

    code = getattr(exc, "error_code", None)
    if code is None:
        detail_codes = exc.get_codes() if hasattr(exc, "get_codes") else None
        if isinstance(detail_codes, str) and detail_codes not in {"error", "invalid"}:
            code = detail_codes
        else:
            code = _DEFAULT_CODES.get(response.status_code, "error")
    if isinstance(exc, exceptions.Throttled):
        code = "rate_limited"
    if isinstance(exc, exceptions.AuthenticationFailed | exceptions.NotAuthenticated) and code in {
        "authentication_failed",
        "not_authenticated",
    }:
        code = "not_authenticated" if isinstance(exc, exceptions.NotAuthenticated) else "token_invalid"

    detail = exc.detail if hasattr(exc, "detail") else str(exc)
    message = detail if isinstance(detail, str) else _("The request could not be completed.")
    response.data = _error_body(message, code, getattr(exc, "details", None))
    retry_after = getattr(exc, "retry_after", None) or getattr(exc, "wait", None)
    if retry_after:
        response["Retry-After"] = str(int(retry_after))
    return response
