"""Retention purge jobs (PRIVACY_AND_DATA_PROTECTION §6; decision D-12).

Every period is a super-admin platform setting under `retention.*` and defaults to 0, which keeps
the data. Nothing is deleted until D-12 sets the periods; the jobs exist so that switching them on
is a settings change, not new code. Each run writes one audit record with the counts.

* Messages: deleted from conversations locked (connection ended or blocked) more than N days ago.
  The conversation row stays, so both members still see that it existed. A conversation is kept
  while either member has an open report against the other, because it may be evidence.
* OTP records: expired codes older than N days.
* Sessions: revoked sessions older than N days, and sessions idle past both N days and the refresh
  token lifetime (they can no longer be used). A missing session row is treated as revoked.
* Recently viewed: entries not refreshed for N days.

Identity documents have their own job (`verification.services.purge_decided_documents`). Deleted
accounts (SEC-04.09), moderation evidence and the audit log are not purged here.
"""

from __future__ import annotations

from datetime import timedelta

from django.conf import settings
from django.db import transaction
from django.db.models import Q
from django.utils import timezone

from core import platform_settings as ps
from core.audit import audit


def _cutoff(key: str, now):
    days = ps.get(key)
    return (now - timedelta(days=days)) if days else None


def purge_messages(now) -> int:
    from messaging.models import Conversation, ConversationParticipant, Message
    from moderation.models import Report

    cutoff = _cutoff("retention.messages_after_connection_end_days", now)
    if cutoff is None:
        return 0
    candidates = set(
        Conversation.objects.filter(status=Conversation.Status.LOCKED, locked_at__lt=cutoff).values_list(
            "pk", flat=True
        )
    )
    if not candidates:
        return 0
    # An open report filed by one participant against the other's account holds the conversation.
    open_pairs = {
        frozenset(pair)
        for pair in Report.objects.filter(status__in=Report.OPEN_STATUSES).values_list(
            "reporter_id", "target_user_id"
        )
    }
    if open_pairs:
        owners: dict = {}
        for conv_id, owner_id in ConversationParticipant.objects.filter(
            conversation_id__in=candidates
        ).values_list("conversation_id", "profile__owner_user_id"):
            owners.setdefault(conv_id, set()).add(owner_id)
        candidates -= {c for c, users in owners.items() if frozenset(users) in open_pairs}
    conversations = list(candidates)
    deleted, _detail = Message.objects.filter(conversation__in=conversations).delete()
    return deleted


def purge_otp_records(now) -> int:
    from authentication.models import OTPVerification

    cutoff = _cutoff("retention.otp_records_days", now)
    if cutoff is None:
        return 0
    deleted, _detail = OTPVerification.objects.filter(created_at__lt=cutoff, expires_at__lt=now).delete()
    return deleted


def purge_sessions(now) -> int:
    from authentication.models import UserSession

    cutoff = _cutoff("retention.ended_sessions_days", now)
    if cutoff is None:
        return 0
    idle_cutoff = min(cutoff, now - settings.SIMPLE_JWT["REFRESH_TOKEN_LIFETIME"])
    deleted, _detail = UserSession.objects.filter(
        Q(revoked_at__lt=cutoff) | Q(revoked_at__isnull=True, last_used_at__lt=idle_cutoff)
    ).delete()
    return deleted


def purge_recently_viewed(now) -> int:
    from matchmaking.models import RecentlyViewed

    cutoff = _cutoff("retention.recently_viewed_days", now)
    if cutoff is None:
        return 0
    deleted, _detail = RecentlyViewed.objects.filter(last_viewed_at__lt=cutoff).delete()
    return deleted


JOBS = {
    "messages": purge_messages,
    "otp_records": purge_otp_records,
    "sessions": purge_sessions,
    "recently_viewed": purge_recently_viewed,
}


def run_all(now=None) -> dict[str, int]:
    """Run every purge whose period is set. Returns rows deleted per job (0 for jobs that are off).
    Writes one audit record when anything was deleted. Idempotent."""
    now = now or timezone.now()
    counts = {}
    for name, job in JOBS.items():
        with transaction.atomic():
            counts[name] = job(now)
    if any(counts.values()):
        audit("retention.purged", target_type="retention", target_id="scheduled", after=counts)
    return counts
