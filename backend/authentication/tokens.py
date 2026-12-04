"""JWT issuing, rotation with reuse detection, and session revocation (SECURITY.md §2).

Every login creates a UserSession. Access and refresh tokens carry its id as `sid`, the
user's active roles and `amr` (authentication methods: otp, pwd, totp). Refresh tokens are
rotated on every use; presenting an already-rotated (blacklisted) refresh token is treated as
theft and revokes the whole session."""

from django.db import transaction
from django.utils import timezone
from django.utils.translation import gettext_lazy as _
from rest_framework_simplejwt.exceptions import TokenError
from rest_framework_simplejwt.settings import api_settings as jwt_settings
from rest_framework_simplejwt.state import token_backend
from rest_framework_simplejwt.token_blacklist.models import BlacklistedToken, OutstandingToken
from rest_framework_simplejwt.tokens import RefreshToken

from authentication.models import User, UserSession
from core.audit import audit
from core.exceptions import AppError
from core.request_meta import client_ip, describe_user_agent


def _client_meta(request) -> dict:
    if request is None:
        return {}
    return {
        "ip": client_ip(request),
        "user_agent": request.META.get("HTTP_USER_AGENT", "")[:300],
    }


def start_session(
    user: User, amr: list[str], request=None, *, device_name: str = "", platform: str = ""
) -> UserSession:
    meta = _client_meta(request)
    if not device_name:
        device_name = describe_user_agent(meta.get("user_agent", ""))
    return UserSession.objects.create(
        user=user,
        amr=sorted(set(amr)),
        device_name=device_name[:120],
        platform=platform[:20],
        **meta,
    )


def issue_tokens(user: User, session: UserSession) -> dict:
    user.invalidate_role_cache()
    refresh = RefreshToken.for_user(user)
    refresh["sid"] = str(session.id)
    refresh["roles"] = sorted(user.role_codes)
    refresh["amr"] = session.amr
    access = refresh.access_token
    return {
        "access": str(access),
        "refresh": str(refresh),
        "access_expires_in": int(jwt_settings.ACCESS_TOKEN_LIFETIME.total_seconds()),
        "session_id": str(session.id),
    }


def revoke_session(session: UserSession, reason: str) -> None:
    if session.revoked_at is None:
        session.revoked_at = timezone.now()
        session.revoked_reason = reason
        session.save(update_fields=["revoked_at", "revoked_reason", "updated_at"])


def revoke_all_sessions(user: User, reason: str, *, keep_session_id=None) -> int:
    sessions = UserSession.objects.filter(user=user, revoked_at__isnull=True)
    if keep_session_id is not None:
        sessions = sessions.exclude(id=keep_session_id)
    return sessions.update(revoked_at=timezone.now(), revoked_reason=reason)


def rotate_refresh(raw: str, request=None) -> dict:
    invalid = AppError(
        _("Your session has expired. Please sign in again."), code="token_invalid", status_code=401
    )
    try:
        payload = token_backend.decode(raw, verify=True)
    except TokenError:
        raise invalid from None
    except Exception:  # noqa: BLE001 - malformed tokens of any kind
        raise invalid from None
    if payload.get("token_type") != "refresh" or "sid" not in payload:
        raise invalid

    with transaction.atomic():
        session = (
            UserSession.objects.select_for_update().select_related("user").filter(id=payload["sid"]).first()
        )
        if session is None or session.revoked_at is not None or not session.user.is_active:
            raise invalid
        if BlacklistedToken.objects.filter(token__jti=payload["jti"]).exists():
            revoke_session(session, "refresh_token_reuse")
            audit("auth.refresh_token_reuse", actor=session.user, target=session, request=request)
            reuse = AppError(
                _("Your session has expired. Please sign in again."), code="token_reused", status_code=401
            )
        else:
            reuse = None
            try:
                old = RefreshToken(raw)
                old.blacklist()
            except TokenError:
                raise invalid from None
            session.last_used_at = timezone.now()
            session.save(update_fields=["last_used_at", "updated_at"])
            tokens = issue_tokens(session.user, session)
    if reuse is not None:
        raise reuse
    return tokens


def blacklist_refresh_quietly(raw: str | None) -> None:
    if not raw:
        return
    try:
        RefreshToken(raw).blacklist()
    except TokenError:
        pass


def outstanding_count(user: User) -> int:  # used by tests/admin diagnostics
    return OutstandingToken.objects.filter(user=user).count()
