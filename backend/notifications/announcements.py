"""Publishing platform announcements (Phase 5; scheduling added in Phase 7).

Announcements are in-app only: no email, SMS or push is sent, so a mistake cannot go out through
paid channels. Members who switched off in-app announcements do not receive them. Publishing is
idempotent: each member's copy carries the de-duplication key `announcement:<id>`, and the
announcement row is locked while it is published, so a retried task never doubles it.
"""

from __future__ import annotations

from django.db import transaction
from django.utils import timezone

from authentication.models import User
from notifications.models import Announcement, Notification, NotificationPreference

AUDIENCE_ROLES = {
    "all": ("candidate", "guardian", "broker_owner"),
    "candidates": ("candidate",),
    "guardians": ("guardian",),
    "brokers": ("broker_owner",),
}


def audience_user_ids(audience: str):
    opted_out = NotificationPreference.objects.filter(category="announcements", in_app=False).values(
        "user_id"
    )
    return (
        User.objects.filter(
            status="active",
            user_roles__role__code__in=AUDIENCE_ROLES[audience],
            user_roles__revoked_at__isnull=True,
        )
        .exclude(id__in=opted_out)
        .distinct()
        .values_list("id", flat=True)
    )


def publish(announcement_id) -> Announcement | None:
    with transaction.atomic():
        ann = Announcement.objects.select_for_update().filter(pk=announcement_id).first()
        if ann is None or ann.status == Announcement.Status.CANCELLED or ann.published_at:
            return ann
        key = f"announcement:{ann.pk}"
        params = {
            "_en": {"title": ann.title_en, "body": ann.body_en},
            "_ml": {"title": ann.title_ml, "body": ann.body_ml},
        }
        rows = [
            Notification(
                user_id=uid,
                type="announcement",
                category="announcements",
                title_key="announcement.title",
                body_key="announcement.body",
                params=params,
                data={"announcement_id": str(ann.pk)},
                channels_sent=["in_app"],
                dedupe_key=key,
            )
            for uid in audience_user_ids(ann.audience)
        ]
        Notification.objects.bulk_create(rows, batch_size=1000, ignore_conflicts=True)
        ann.recipients = Notification.objects.filter(dedupe_key=key).count()
        ann.status = Announcement.Status.PUBLISHED
        ann.published_at = timezone.now()
        ann.save(update_fields=["recipients", "status", "published_at", "updated_at"])
    return ann


def publish_due() -> int:
    due = Announcement.objects.filter(
        status=Announcement.Status.SCHEDULED, publish_at__lte=timezone.now(), published_at__isnull=True
    ).values_list("id", flat=True)
    count = 0
    for ann_id in list(due):
        ann = publish(ann_id)
        if ann is not None and ann.status == Announcement.Status.PUBLISHED:
            count += 1
            from core.audit import audit

            audit(
                "announcement.published",
                actor=None,
                actor_role="system",
                target=ann,
                after={"audience": ann.audience, "recipients": ann.recipients},
            )
    return count
