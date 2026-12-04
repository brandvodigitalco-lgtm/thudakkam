"""Audit logging service. Every privileged action calls `audit()` inside its transaction."""

from typing import Any

from django.utils import timezone

from core.middleware import get_current_request_id
from core.models import AuditLog

REDACTED_KEYS = {"password", "otp", "code", "token", "secret", "refresh", "access", "recovery_codes"}


def _redact(data: Any) -> Any:
    if isinstance(data, dict):
        return {k: ("[redacted]" if k.lower() in REDACTED_KEYS else _redact(v)) for k, v in data.items()}
    if isinstance(data, list):
        return [_redact(v) for v in data]
    return data


def client_ip(request) -> str | None:
    if request is None:
        return None
    return request.META.get("REMOTE_ADDR")


def audit(
    action: str,
    *,
    actor=None,
    actor_role: str = "",
    target=None,
    target_type: str = "",
    target_id: str = "",
    reason_code: str = "",
    reason_text: str = "",
    before: Any = None,
    after: Any = None,
    request=None,
) -> AuditLog:
    if target is not None:
        target_type = target_type or target._meta.label_lower
        target_id = target_id or str(target.pk)
    return AuditLog.objects.create(
        actor=actor if (actor is not None and getattr(actor, "is_authenticated", False)) else None,
        actor_role=actor_role,
        action=action,
        target_type=target_type,
        target_id=str(target_id),
        reason_code=reason_code,
        reason_text=reason_text,
        before=_redact(before),
        after=_redact(after),
        ip=client_ip(request),
        user_agent=(request.META.get("HTTP_USER_AGENT", "")[:300] if request is not None else ""),
        request_id=get_current_request_id() or "",
        occurred_at=timezone.now(),
    )
