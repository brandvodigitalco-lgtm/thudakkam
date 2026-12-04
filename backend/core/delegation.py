"""Single entry point for delegated access (SECURITY_ARCHITECTURE §5).

Guardians are implemented (Phase 3). Brokers will add their branch in Phase 4 using the same
five-condition contract; until then broker delegation is always refused."""

from django.utils.translation import gettext_lazy as _

from core.exceptions import Forbidden


def authorize_delegate(actor, relationship_id, action: str, *, fields=None, kind: str = "guardian"):
    if kind == "guardian":
        from guardians.access import authorize

        return authorize(actor, relationship_id, action, sections=fields)
    raise Forbidden(_("Delegated access is not available."), code="permission_denied")
