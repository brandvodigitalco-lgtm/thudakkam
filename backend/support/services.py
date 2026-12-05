"""Support case workflow (Phase 5)."""

from datetime import timedelta

from django.db import transaction
from django.utils import timezone
from django.utils.translation import gettext_lazy as _

from authentication.admin_permissions import admin_permissions_for
from authentication.models import User
from core import platform_settings as ps
from core.audit import audit
from core.exceptions import AppError, Conflict, Forbidden
from support.models import SupportCase, SupportMessage

# Allowed status changes by staff. Members can only reply (which reopens a waiting case) or close.
STAFF_TRANSITIONS = {
    "open": {"in_progress", "waiting_on_user", "resolved", "closed"},
    "in_progress": {"waiting_on_user", "resolved", "closed"},
    "waiting_on_user": {"in_progress", "resolved", "closed"},
    "resolved": {"in_progress", "closed"},
    "closed": set(),
}


def _notify_status(case: SupportCase) -> None:
    from notifications.services import notify

    notify(
        case.requester,
        "support",
        "support.status.title",
        f"support.status.{case.status}.body",
        params={"subject": case.subject[:60]},
        data={"path": f"/support/{case.pk}"},
    )


def open_case(
    user: User, *, category: str, subject: str, description: str, reference: str = "", request=None
):
    subject, description = (subject or "").strip(), (description or "").strip()
    if category not in SupportCase.Category.values:
        raise AppError(_("Choose a category."), code="invalid_category")
    if not subject or len(description) < 10:
        raise AppError(_("Add a subject and describe your question."), code="description_required")
    day = timezone.now() - timedelta(days=1)
    if SupportCase.objects.filter(requester=user, created_at__gte=day).count() >= ps.get(
        "support.cases_per_day"
    ):
        raise AppError(
            _("You have opened the maximum number of requests today. Try again tomorrow."),
            code="rate_limited",
            status_code=429,
        )
    with transaction.atomic():
        case = SupportCase.objects.create(
            requester=user,
            category=category,
            subject=subject[:150],
            description=description[:4000],
            reference=(reference or "").strip()[:100],
        )
        audit(
            "support.case_opened",
            actor=user,
            actor_role="member",
            target=case,
            after={"category": category},
            request=request,
        )
    from notifications.services import notify

    notify(
        user,
        "support",
        "support.received.title",
        "support.received.body",
        params={"subject": case.subject[:60]},
        data={"path": f"/support/{case.pk}"},
    )
    return case


def member_reply(user: User, case_id, body: str, *, request=None) -> SupportMessage:
    body = (body or "").strip()
    if not body:
        raise AppError(_("Write a message."), code="message_required")
    with transaction.atomic():
        case = SupportCase.objects.select_for_update().filter(pk=case_id, requester=user).first()
        if case is None:
            raise AppError(_("Not found."), code="not_found", status_code=404)
        if case.status == SupportCase.Status.CLOSED:
            raise Conflict(
                _("This request is closed. Open a new one if you still need help."), code="invalid_state"
            )
        msg = SupportMessage.objects.create(case=case, author=user, body=body[:4000])
        if case.status in (SupportCase.Status.WAITING_ON_USER, SupportCase.Status.RESOLVED):
            case.status = (
                SupportCase.Status.OPEN if not case.assigned_to_id else SupportCase.Status.IN_PROGRESS
            )
            case.resolved_at = None
        case.save(update_fields=["status", "resolved_at", "updated_at"])
    return msg


def member_close(user: User, case_id, *, request=None) -> SupportCase:
    with transaction.atomic():
        case = SupportCase.objects.select_for_update().filter(pk=case_id, requester=user).first()
        if case is None:
            raise AppError(_("Not found."), code="not_found", status_code=404)
        if case.status == SupportCase.Status.CLOSED:
            raise Conflict(_("This request is already closed."), code="invalid_state")
        case.status = SupportCase.Status.CLOSED
        case.save(update_fields=["status", "updated_at"])
        audit("support.case_closed_by_member", actor=user, actor_role="member", target=case, request=request)
    return case


# ------------------------------------------------------------------ staff


def _locked(case_id) -> SupportCase:
    case = SupportCase.objects.select_for_update().filter(pk=case_id).first()
    if case is None:
        raise AppError(_("Not found."), code="not_found", status_code=404)
    return case


def _check_not_own(case: SupportCase, actor) -> None:
    if case.requester_id == actor.pk:
        raise Forbidden(_("You cannot handle your own support request."), code="self_action_forbidden")


def update_case(
    case_id,
    *,
    actor,
    actor_role: str,
    status=None,
    priority=None,
    assignee_id=None,
    unassign=False,
    request=None,
) -> SupportCase:
    with transaction.atomic():
        case = _locked(case_id)
        _check_not_own(case, actor)
        before = {
            "status": case.status,
            "priority": case.priority,
            "assigned_to": str(case.assigned_to_id or ""),
        }
        status_changed = False
        if assignee_id or unassign:
            if unassign:
                case.assigned_to = None
            else:
                assignee = User.objects.filter(pk=assignee_id).first()
                if assignee is None or "support.view" not in admin_permissions_for(assignee):
                    raise AppError(_("Choose a support admin."), code="invalid_assignee")
                if assignee.pk == case.requester_id:
                    raise AppError(_("Choose a support admin."), code="invalid_assignee")
                case.assigned_to = assignee
                if case.status == SupportCase.Status.OPEN:
                    case.status, status_changed = SupportCase.Status.IN_PROGRESS, True
        if priority:
            if priority not in SupportCase.Priority.values:
                raise AppError(_("Choose a valid priority."), code="invalid_priority")
            case.priority = priority
        if status and status != case.status:
            if status not in STAFF_TRANSITIONS.get(case.status, set()):
                raise Conflict(_("This status change is not allowed."), code="invalid_transition")
            case.status, status_changed = status, True
            case.resolved_at = timezone.now() if status == SupportCase.Status.RESOLVED else None
        case.save()
        after = {
            "status": case.status,
            "priority": case.priority,
            "assigned_to": str(case.assigned_to_id or ""),
        }
        if after != before:
            audit(
                "support.case_updated",
                actor=actor,
                actor_role=actor_role,
                target=case,
                before=before,
                after=after,
                request=request,
            )
        if status_changed:
            _notify_status(case)
    return case


def staff_message(
    case_id, *, actor, actor_role: str, body: str, internal: bool, request=None
) -> SupportMessage:
    from notifications.services import notify

    body = (body or "").strip()
    if not body:
        raise AppError(_("Write a message."), code="message_required")
    with transaction.atomic():
        case = _locked(case_id)
        _check_not_own(case, actor)
        if case.status == SupportCase.Status.CLOSED and not internal:
            raise Conflict(_("This request is closed."), code="invalid_state")
        msg = SupportMessage.objects.create(
            case=case, author=actor, from_staff=True, is_internal=internal, body=body[:4000]
        )
        audit(
            "support.internal_note" if internal else "support.reply",
            actor=actor,
            actor_role=actor_role,
            target=case,
            after={"message_id": str(msg.pk)},
            request=request,
        )
        if not internal:
            notify(
                case.requester,
                "support",
                "support.reply.title",
                "support.reply.body",
                params={"subject": case.subject[:60]},
                data={"path": f"/support/{case.pk}"},
            )
    return msg
