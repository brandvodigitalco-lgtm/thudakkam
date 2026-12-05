"""Platform feature flags (Phase 5). Each flag is an admin setting `features.<name>_enabled`."""

from django.utils.translation import gettext_lazy as _

from core import platform_settings as ps
from core.exceptions import AppError


def enabled(name: str) -> bool:
    return bool(ps.get(f"features.{name}_enabled"))


def require(name: str) -> None:
    if not enabled(name):
        raise AppError(
            _("This feature is turned off for now. Please try again later."),
            code="feature_disabled",
            status_code=503,
            details={"feature": name},
        )
