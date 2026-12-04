from datetime import timedelta

from django.utils import timezone
from django.utils.translation import gettext_lazy as _
from rest_framework_simplejwt.authentication import JWTAuthentication

from authentication.models import UserSession
from core import platform_settings as ps
from core.exceptions import AppError

TOUCH_INTERVAL = timedelta(seconds=60)


class SessionAwareJWTAuthentication(JWTAuthentication):
    """Validates the JWT, then checks on every request that its session is still active and the
    account is active — so logout, logout-all, suspension and token-reuse revocation take
    effect immediately. Privileged (MFA) sessions expire after the admin idle timeout."""

    def get_user(self, validated_token):
        user = super().get_user(validated_token)
        sid = validated_token.get("sid")
        session = (
            UserSession.objects.filter(id=sid, user=user)
            .only("id", "revoked_at", "last_used_at", "amr")
            .first()
            if sid
            else None
        )
        if session is None or session.revoked_at is not None:
            raise AppError(
                _("Your session has ended. Please sign in again."), code="session_revoked", status_code=401
            )
        if not user.is_active:
            raise AppError(_("This account is not active."), code="account_suspended", status_code=401)

        now = timezone.now()
        if "mfa" in (session.amr or []):
            idle = timedelta(minutes=ps.get("auth.admin_idle_timeout_minutes"))
            if now - session.last_used_at > idle:
                UserSession.objects.filter(id=session.id).update(
                    revoked_at=now, revoked_reason="idle_timeout"
                )
                raise AppError(
                    _("Your session timed out. Please sign in again."),
                    code="session_expired",
                    status_code=401,
                )
        if now - session.last_used_at > TOUCH_INTERVAL:
            UserSession.objects.filter(id=session.id).update(last_used_at=now)
        user.current_session_id = session.id
        return user
