"""Candidate-to-candidate messaging (Phase 7, DATABASE_SCHEMA.md §3.8).

A conversation exists only for a mutual connection (MatchConnection), which is created only when
the receiving candidate accepts an interest the sending candidate approved. Eligibility is
re-checked on every read and send (messaging.eligibility), never trusted from this table alone.

Message text is encrypted at rest with the platform field-encryption key (Fernet) and never
written to logs, audit entries or notifications. Media messages are not supported.
"""

from django.db import models
from django.db.models import Q

from core.models import BaseModel


class Conversation(BaseModel):
    class Status(models.TextChoices):
        ACTIVE = "active"
        # Locked when the connection ends or is blocked; it never reopens. A new mutual
        # connection between the same members gets a new conversation.
        LOCKED = "locked"

    connection = models.OneToOneField(
        "matchmaking.MatchConnection", on_delete=models.PROTECT, related_name="conversation"
    )
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.ACTIVE, db_index=True)
    last_message_at = models.DateTimeField(null=True, blank=True, db_index=True)
    locked_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        db_table = "conversations"


class ConversationParticipant(BaseModel):
    conversation = models.ForeignKey(Conversation, on_delete=models.CASCADE, related_name="participants")
    profile = models.ForeignKey(
        "candidates.CandidateProfile", on_delete=models.CASCADE, related_name="conversation_memberships"
    )
    last_read_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        db_table = "conversation_participants"
        constraints = [
            models.UniqueConstraint(fields=["conversation", "profile"], name="uniq_conversation_participant")
        ]


class Message(BaseModel):
    conversation = models.ForeignKey(Conversation, on_delete=models.CASCADE, related_name="messages")
    sender_profile = models.ForeignKey(
        "candidates.CandidateProfile", on_delete=models.CASCADE, related_name="+"
    )
    body_encrypted = models.TextField()
    # Sent by the client so a retried send never creates a second message.
    client_id = models.UUIDField(null=True, blank=True)

    class Meta:
        db_table = "messages"
        indexes = [models.Index(fields=["conversation", "-created_at"], name="message_history_idx")]
        constraints = [
            models.UniqueConstraint(
                fields=["sender_profile", "client_id"],
                condition=Q(client_id__isnull=False),
                name="uniq_message_client_id",
            )
        ]
