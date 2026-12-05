"""Messaging rules (Phase 7). Mandatory rule: private communication between candidates is
permitted only after mutual interest acceptance.

Every read and every send calls `require_access`, which re-checks, from the database:
* the caller's own candidate profile is a participant (otherwise 404, so ids reveal nothing);
* the messaging feature is on;
* the conversation and its mutual connection are still active;
* both members' accounts are active (suspended, deactivated or deleted accounts lock it);
* neither member has blocked the other.
Guardians and brokers never pass the first check: they have no participant row, whatever their
permissions or plan. No subscription or entitlement is consulted, so payment cannot open a
conversation that the rules above do not allow.
"""

from __future__ import annotations

import re
import uuid
from datetime import timedelta

from django.core.cache import cache
from django.db import IntegrityError, transaction
from django.db.models import Q
from django.http import Http404
from django.utils import timezone
from django.utils.translation import gettext_lazy as _

from candidates.models import CandidateProfile
from core import features
from core import platform_settings as ps
from core.audit import audit
from core.crypto import decrypt_text, encrypt_text
from core.exceptions import AppError, Forbidden, RateLimited
from matchmaking.models import BlockedProfile, MatchConnection
from messaging.models import Conversation, ConversationParticipant, Message

UNAVAILABLE = _("This conversation is no longer available.")
PAGE_SIZE = 30
# C0 control characters other than tab and newline, plus DEL and bidi overrides that can disguise text.
_FORBIDDEN = re.compile("[\\x00-\\x08\\x0b-\\x1f\\x7f\\u202a-\\u202e\\u2066-\\u2069]")


# ------------------------------------------------------------------ conversations


def open_for_connection(connection: MatchConnection) -> Conversation:
    """Called when a mutual connection is created (and lazily for older connections)."""
    conv, created = Conversation.objects.get_or_create(connection=connection)
    if created:
        ConversationParticipant.objects.bulk_create(
            [
                ConversationParticipant(conversation=conv, profile_id=connection.profile_a_id),
                ConversationParticipant(conversation=conv, profile_id=connection.profile_b_id),
            ],
            ignore_conflicts=True,
        )
    return conv


def lock_for_pair(a: CandidateProfile, b: CandidateProfile) -> int:
    lo, hi = sorted([a.pk, b.pk])
    return Conversation.objects.filter(
        connection__profile_a_id=lo, connection__profile_b_id=hi, status=Conversation.Status.ACTIVE
    ).update(status=Conversation.Status.LOCKED, locked_at=timezone.now())


def _ensure_conversations(profile: CandidateProfile) -> None:
    missing = MatchConnection.objects.filter(
        Q(profile_a=profile) | Q(profile_b=profile),
        status=MatchConnection.Status.ACTIVE,
        conversation__isnull=True,
    )
    for connection in missing:
        open_for_connection(connection)


def _other_id(conv: Conversation, profile: CandidateProfile):
    c = conv.connection
    return c.profile_b_id if c.profile_a_id == profile.pk else c.profile_a_id


def _blocked(a_id, b_id) -> bool:
    return BlockedProfile.objects.filter(
        Q(blocker_id=a_id, blocked_id=b_id) | Q(blocker_id=b_id, blocked_id=a_id)
    ).exists()


def eligible(conv: Conversation, profile: CandidateProfile, *, blocked: set | None = None) -> bool:
    """`blocked` (matchmaking.eligibility.blocked_ids of `profile`) is passed by lists that check
    many conversations: the other member then comes from the connection already loaded with its
    owner, and the block check costs no query. The rules are the same either way."""
    if conv.status != Conversation.Status.ACTIVE:
        return False
    connection = conv.connection
    if connection.status != MatchConnection.Status.ACTIVE:
        return False
    if blocked is None:
        other = (
            CandidateProfile.objects.select_related("owner_user").filter(pk=_other_id(conv, profile)).first()
        )
    else:
        other = connection.profile_b if connection.profile_a_id == profile.pk else connection.profile_a
    for p in (profile, other):
        if p is None or p.owner_user is None or p.owner_user.status != "active":
            return False
    if blocked is not None:
        return other.pk not in blocked
    return not _blocked(profile.pk, other.pk)


def member_conversation(profile: CandidateProfile, conversation_id) -> Conversation:
    """The conversation only if the caller's own profile is a participant; otherwise 404."""
    conv = (
        Conversation.objects.select_related("connection")
        .filter(pk=conversation_id, participants__profile=profile)
        .first()
    )
    if conv is None:
        raise Http404
    return conv


def require_access(profile: CandidateProfile, conversation_id) -> Conversation:
    features.require("messaging")
    conv = member_conversation(profile, conversation_id)
    if not eligible(conv, profile):
        if (
            conv.status == Conversation.Status.ACTIVE
            and conv.connection.status != MatchConnection.Status.ACTIVE
        ):
            Conversation.objects.filter(pk=conv.pk).update(
                status=Conversation.Status.LOCKED, locked_at=timezone.now()
            )
        raise Forbidden(UNAVAILABLE, code="conversation_unavailable")
    return conv


def conversations_for(profile: CandidateProfile) -> list[Conversation]:
    """Only conversations the member may use right now; locked or ineligible ones are left out
    entirely, so the list never reveals another member's status."""
    features.require("messaging")
    _ensure_conversations(profile)
    from matchmaking.eligibility import blocked_ids

    blocked = blocked_ids(profile)
    convs = (
        Conversation.objects.select_related(
            "connection__profile_a__owner_user", "connection__profile_b__owner_user"
        )
        .filter(
            participants__profile=profile,
            status=Conversation.Status.ACTIVE,
            connection__status=MatchConnection.Status.ACTIVE,
        )
        .order_by("-last_message_at", "-created_at")
    )
    return [c for c in convs if eligible(c, profile, blocked=blocked)]


def other_profile(conv: Conversation, profile: CandidateProfile) -> CandidateProfile:
    c = conv.connection
    other = c.profile_b if c.profile_a_id == profile.pk else c.profile_a  # cached when preloaded
    return other


def list_summaries(convs: list[Conversation], profile: CandidateProfile) -> dict:
    """Last message and unread count for many conversations in two queries:
    {conversation_id: (last_message | None, unread)}. Same rules as `unread_count`."""
    from django.db.models import Count, F

    ids = [c.pk for c in convs]
    if not ids:
        return {}
    last = {
        m.conversation_id: m
        for m in Message.objects.filter(conversation_id__in=ids)
        .order_by("conversation_id", "-created_at")
        .distinct("conversation_id")
    }
    unread = dict(
        ConversationParticipant.objects.filter(conversation_id__in=ids, profile=profile)
        .annotate(
            unread=Count(
                "conversation__messages",
                filter=~Q(conversation__messages__sender_profile=profile)
                & (
                    Q(last_read_at__isnull=True) | Q(conversation__messages__created_at__gt=F("last_read_at"))
                ),
            )
        )
        .values_list("conversation_id", "unread")
    )
    return {pk: (last.get(pk), unread.get(pk, 0)) for pk in ids}


def _participant(conv: Conversation, profile_id) -> ConversationParticipant:
    return ConversationParticipant.objects.get(conversation=conv, profile_id=profile_id)


def unread_count(conv: Conversation, profile: CandidateProfile) -> int:
    me = _participant(conv, profile.pk)
    qs = conv.messages.exclude(sender_profile=profile)
    if me.last_read_at:
        qs = qs.filter(created_at__gt=me.last_read_at)
    return qs.count()


# ------------------------------------------------------------------ messages


def body_of(message: Message) -> str:
    return decrypt_text(message.body_encrypted)


def clean_body(raw) -> str:
    if not isinstance(raw, str):
        raise AppError(_("Write a message."), code="message_required")
    text = raw.replace("\r\n", "\n").strip()
    if not text:
        raise AppError(_("Write a message."), code="message_required")
    limit = ps.get("messaging.max_length")
    if len(text) > limit:
        raise AppError(
            _("Messages can be up to {limit} characters.").format(limit=limit), code="message_too_long"
        )
    if _FORBIDDEN.search(text):
        raise AppError(_("The message contains characters that cannot be sent."), code="message_invalid")
    return text


def _throttle(profile: CandidateProfile) -> None:
    per_minute = ps.get("messaging.messages_per_minute")
    key = f"rl:msg:{profile.pk}:{timezone.now():%Y%m%d%H%M}"
    if not cache.add(key, 1, 70):
        try:
            count = cache.incr(key)
        except ValueError:
            cache.set(key, 1, 70)
            count = 1
        if count > per_minute:
            raise RateLimited(
                _("You are sending messages too quickly. Please wait a moment."), code="rate_limited"
            )
    since = timezone.now() - timedelta(days=1)
    if Message.objects.filter(sender_profile=profile, created_at__gte=since).count() >= ps.get(
        "messaging.messages_per_day"
    ):
        raise RateLimited(
            _("You have reached today's message limit. Try again tomorrow."), code="message_limit"
        )


def _notify_recipient(conv: Conversation, sender: CandidateProfile) -> None:
    from notifications.services import notify

    recipient = other_profile(conv, sender)
    user = recipient.owner_user
    if user is None:
        return
    read = _participant(conv, recipient.pk).last_read_at
    # One notification per unread batch: the key changes only after the recipient reads.
    marker = read.strftime("%Y%m%d%H%M%S%f") if read else "never"
    notify(
        user,
        "message.received",
        "message.received.title",
        "message.received.body",
        params={"name": sender.display_name},
        data={"path": f"/candidate/messages/{conv.pk}", "conversation_id": str(conv.pk)},
        dedupe_key=f"message:{conv.pk}:{marker}",
    )


def send(profile: CandidateProfile, conversation_id, raw_body, *, client_id=None) -> tuple[Message, bool]:
    """Returns (message, created). A repeated `client_id` returns the original message."""
    conv = require_access(profile, conversation_id)
    if client_id:
        try:
            client_id = uuid.UUID(str(client_id))
        except ValueError:
            raise AppError(_("Invalid request."), code="invalid_client_id") from None
        existing = Message.objects.filter(sender_profile=profile, client_id=client_id).first()
        if existing is not None:
            if existing.conversation_id != conv.pk:
                raise AppError(_("Invalid request."), code="invalid_client_id")
            return existing, False
    body = clean_body(raw_body)
    _throttle(profile)
    now = timezone.now()
    try:
        with transaction.atomic():
            message = Message.objects.create(
                conversation=conv,
                sender_profile=profile,
                body_encrypted=encrypt_text(body),
                client_id=client_id,
            )
            Conversation.objects.filter(pk=conv.pk).update(last_message_at=now)
            ConversationParticipant.objects.filter(conversation=conv, profile=profile).update(
                last_read_at=now
            )
    except IntegrityError:
        return Message.objects.get(sender_profile=profile, client_id=client_id), False
    _notify_recipient(conv, profile)
    return message, True


def history(profile: CandidateProfile, conversation_id, *, before=None) -> tuple[Conversation, list, bool]:
    """Newest first, PAGE_SIZE at a time; `before` is a message id from the previous page."""
    conv = require_access(profile, conversation_id)
    qs = conv.messages.order_by("-created_at", "-id")
    if before:
        anchor = conv.messages.filter(pk=before).first()
        if anchor is None:
            raise AppError(_("Invalid request."), code="invalid_cursor")
        qs = qs.filter(
            Q(created_at__lt=anchor.created_at) | Q(created_at=anchor.created_at, id__lt=anchor.id)
        )
    rows = list(qs[: PAGE_SIZE + 1])
    return conv, rows[:PAGE_SIZE], len(rows) > PAGE_SIZE


def mark_read(profile: CandidateProfile, conversation_id) -> None:
    from notifications.models import Notification

    conv = require_access(profile, conversation_id)
    now = timezone.now()
    ConversationParticipant.objects.filter(conversation=conv, profile=profile).update(last_read_at=now)
    if profile.owner_user_id:
        Notification.objects.filter(
            user_id=profile.owner_user_id,
            type="message.received",
            data__conversation_id=str(conv.pk),
            read_at__isnull=True,
        ).update(read_at=now)


def other_read_at(conv: Conversation, profile: CandidateProfile):
    return _participant(conv, _other_id(conv, profile)).last_read_at


# ------------------------------------------------------------------ safety


def report(profile: CandidateProfile, conversation_id, *, category: str, description: str, request=None):
    """Uses the existing moderation reports. Works on locked conversations too (a member may block
    first and report afterwards). Moderators see the report and a conversation reference, never the
    message text."""
    from moderation.services import create_report

    conv = member_conversation(profile, conversation_id)
    other = other_profile(conv, profile)
    return create_report(
        profile.owner_user,
        category=category,
        description=description,
        user_id=other.owner_user_id,
        content_ref=f"conversation:{conv.pk}",
        request=request,
    )


def block(profile: CandidateProfile, conversation_id, *, actor, request=None) -> None:
    from matchmaking.services import block as block_profile

    conv = member_conversation(profile, conversation_id)
    other = other_profile(conv, profile)
    block_profile(profile, other, actor=actor, request=request)
    audit(
        "conversation.locked_by_block",
        actor=actor,
        actor_role="candidate",
        target=conv,
        request=request,
    )
