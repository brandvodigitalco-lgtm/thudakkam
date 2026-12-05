"""Candidate messaging API (/api/v1/candidate/conversations/...). Candidates only: guardians and
brokers have no route here and no participant row. Every call re-checks eligibility in
messaging.services; foreign or unknown conversation ids answer 404."""

from drf_spectacular.utils import extend_schema
from rest_framework import serializers
from rest_framework.views import APIView

from authentication.permissions import IsCandidate
from candidates.serializers import member_card, preload_member_cards
from core.pagination import paginate
from core.responses import ok
from guardians.serializers import iso
from matchmaking.views import me
from messaging import services
from messaging.models import Message
from moderation.models import Report

TAG = ["messaging"]


def message_data(m: Message, viewer_id, other_read_at) -> dict:
    mine = m.sender_profile_id == viewer_id
    return {
        "id": str(m.pk),
        "mine": mine,
        "body": services.body_of(m),
        "created_at": iso(m.created_at),
        # Shown for the viewer's own messages only; there is no delivery receipt, only "read".
        "read": bool(mine and other_read_at and other_read_at >= m.created_at),
    }


def conversation_data(conv, viewer, summary=None) -> dict:
    """`summary` is (last_message, unread) from services.list_summaries; computed when absent."""
    other = services.other_profile(conv, viewer)
    if summary is None:
        summary = (conv.messages.order_by("-created_at").first(), services.unread_count(conv, viewer))
    last, unread = summary
    return {
        "id": str(conv.pk),
        "profile": member_card(other, level="after_mutual"),
        "since": iso(conv.created_at),
        "last_message_at": iso(conv.last_message_at) if conv.last_message_at else None,
        "last_message": (
            {
                "mine": last.sender_profile_id == viewer.pk,
                "preview": services.body_of(last)[:120],
                "created_at": iso(last.created_at),
            }
            if last
            else None
        ),
        "unread": unread,
    }


def conversation_page(convs, viewer) -> list[dict]:
    preload_member_cards([services.other_profile(c, viewer) for c in convs])
    summaries = services.list_summaries(convs, viewer)
    return [conversation_data(c, viewer, summaries[c.pk]) for c in convs]


@extend_schema(tags=TAG)
class ConversationListView(APIView):
    permission_classes = [IsCandidate]

    def get(self, request):
        viewer = me(request)
        convs = services.conversations_for(viewer)
        return paginate(request, self, convs, render_page=lambda page: conversation_page(page, viewer))


@extend_schema(tags=TAG)
class ConversationDetailView(APIView):
    permission_classes = [IsCandidate]

    def get(self, request, conversation_id):
        viewer = me(request)
        conv = services.require_access(viewer, conversation_id)
        return ok(conversation_data(conv, viewer))


class SendSerializer(serializers.Serializer):
    body = serializers.CharField(trim_whitespace=False, allow_blank=True, max_length=4000)
    client_id = serializers.UUIDField(required=False)


@extend_schema(tags=TAG)
class MessageListView(APIView):
    permission_classes = [IsCandidate]

    def get(self, request, conversation_id):
        viewer = me(request)
        conv, rows, has_more = services.history(
            viewer, conversation_id, before=request.query_params.get("before") or None
        )
        other_read = services.other_read_at(conv, viewer)
        items = [message_data(m, viewer.pk, other_read) for m in rows]
        return ok(items, meta={"has_more": has_more, "next_before": items[-1]["id"] if has_more else None})

    @extend_schema(request=SendSerializer)
    def post(self, request, conversation_id):
        viewer = me(request)
        ser = SendSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        message, created = services.send(
            viewer, conversation_id, ser.validated_data["body"], client_id=ser.validated_data.get("client_id")
        )
        return ok(message_data(message, viewer.pk, None), status=201 if created else 200)


@extend_schema(tags=TAG)
class ConversationReadView(APIView):
    permission_classes = [IsCandidate]

    def post(self, request, conversation_id):
        services.mark_read(me(request), conversation_id)
        return ok(None)


class ReportSerializer(serializers.Serializer):
    category = serializers.ChoiceField(choices=Report.Category.choices)
    description = serializers.CharField(max_length=2000)
    block = serializers.BooleanField(required=False, default=False)


@extend_schema(tags=TAG)
class ConversationReportView(APIView):
    """Report the other member through the existing moderation reports; optionally block them in
    the same step. The other member is never told who reported them."""

    permission_classes = [IsCandidate]

    @extend_schema(request=ReportSerializer)
    def post(self, request, conversation_id):
        viewer = me(request)
        ser = ReportSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        d = ser.validated_data
        services.report(
            viewer, conversation_id, category=d["category"], description=d["description"], request=request
        )
        if d["block"]:
            services.block(viewer, conversation_id, actor=request.user, request=request)
        return ok({"blocked": d["block"]}, status=201)


@extend_schema(tags=TAG)
class ConversationBlockView(APIView):
    permission_classes = [IsCandidate]

    def post(self, request, conversation_id):
        viewer = me(request)
        services.block(viewer, conversation_id, actor=request.user, request=request)
        return ok({"blocked": True})
