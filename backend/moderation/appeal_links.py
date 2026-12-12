"""Appeal links for suspended members (PRD §6 appeal paths; BACKEND_AUDIT follow-up).

A suspended member cannot sign in, so the suspension notice carries a signed link instead. The
link can do exactly one thing: show the suspension (type and dates, never the internal reason)
and submit one appeal against that one action. Once an appeal exists the link can no longer
submit (one appeal per action, database constraint) but still shows the suspension with
`appealed: true`, so the page can say the appeal was sent. It stops working entirely when:

* the appeal window (`moderation.appeal_window_days`) closes — the signature's max age;
* the suspension is lifted or has expired — nothing is left to overturn.

The token is signed with the project secret and a dedicated salt; it names the action and the
member, so a link for one action can never reach another member or another decision.
"""

from __future__ import annotations

from django.conf import settings
from django.core import signing
from django.utils.translation import gettext_lazy as _

from core import platform_settings as ps
from core.exceptions import AppError
from moderation import appeals
from moderation.models import ModerationAction

SALT = "thudakkam.moderation.appeal_link"


def make_token(action: ModerationAction) -> str:
    return signing.dumps({"a": str(action.pk), "u": str(action.target_user_id)}, salt=SALT, compress=True)


def link_for(action: ModerationAction) -> str:
    return f"{settings.PORTAL_URL}/appeal?token={make_token(action)}"


def _invalid() -> AppError:
    return AppError(
        _("This appeal link is not valid or has expired. Contact support for help."),
        code="appeal_link_invalid",
        status_code=400,
    )


def action_for(token: str) -> ModerationAction:
    """The suspension the token names, if it can still be appealed through a link."""
    max_age = ps.get("moderation.appeal_window_days") * 24 * 60 * 60
    try:
        payload = signing.loads(token or "", salt=SALT, max_age=max_age)
    except signing.BadSignature as exc:  # includes SignatureExpired
        raise _invalid() from exc
    action = (
        ModerationAction.objects.select_related("target_user")
        .filter(pk=payload.get("a"), target_user_id=payload.get("u"))
        .first()
    )
    if action is None or action.action not in ModerationAction.SUSPENSIONS:
        raise _invalid()
    if not appeals.appealable_actions(action.target_user).filter(pk=action.pk).exists():
        raise _invalid()
    return action


def describe(action: ModerationAction) -> dict:
    return {
        "action": action.action,
        "created_at": action.created_at,
        "ends_at": action.ends_at,
        "appealed": action.appeals.exists(),
    }


def submit(token: str, statement: str, *, request=None):
    action = action_for(token)
    return appeals.submit(
        action.target_user,
        kind="moderation_action",
        statement=statement,
        moderation_action_id=action.pk,
        request=request,
    )
