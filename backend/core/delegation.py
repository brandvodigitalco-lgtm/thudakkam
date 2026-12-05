"""Single entry point for delegated access (SECURITY_ARCHITECTURE §5).

Guardians (Phase 3) and brokers (Phase 4) share the same five-condition contract; any other
kind of delegate is refused."""

from django.utils.translation import gettext_lazy as _

from core.exceptions import Forbidden


def authorize_delegate(actor, relationship_id, action: str, *, fields=None, kind: str = "guardian"):
    if kind == "guardian":
        from guardians.access import authorize

        return authorize(actor, relationship_id, action, sections=fields)
    if kind == "broker":
        from brokers.access import authorize as authorize_broker

        return authorize_broker(actor, relationship_id, action, sections=fields)
    raise Forbidden(_("Delegated access is not available."), code="permission_denied")
