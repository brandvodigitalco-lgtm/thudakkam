"""Candidate discovery, interests, connections, shortlist and blocks (/api/v1/candidate/...).
Accepting or declining an interest exists only here, for the receiving candidate."""

import uuid

from django.db.models import Q
from django.http import Http404
from django.utils import timezone
from django.utils.translation import gettext_lazy as _
from drf_spectacular.utils import extend_schema
from rest_framework import serializers
from rest_framework.views import APIView

from authentication.permissions import IsCandidate
from candidates.models import CandidateProfile
from candidates.serializers import member_card, preload_member_cards
from candidates.services import get_or_create_profile
from core import platform_settings as ps
from core.pagination import paginate
from core.responses import ok
from guardians.serializers import interest_data, iso
from matchmaking import services
from matchmaking.compatibility import explain
from matchmaking.eligibility import eligible_profiles_for, ensure_can_discover, is_eligible
from matchmaking.models import InterestRequest, MatchConnection, RecentlyViewed, Shortlist
from matchmaking.recommendations import recommend
from matchmaking.search import SearchSerializer, search_q
from matchmaking.services import Relations, relationship_level
from subscriptions import entitlements


def me(request) -> CandidateProfile:
    return get_or_create_profile(request.user)


def cards_with_flags(viewer: CandidateProfile, targets) -> list[dict]:
    """Member cards plus the viewer's shortlist and latest-interest flags, for a whole page."""
    preload_member_cards(targets)
    rel = Relations(viewer, targets)
    return [
        member_card(
            t,
            level=rel.level(t),
            extras={
                "shortlisted": t.pk in rel.shortlisted,
                "latest_interest_status": rel.latest_status.get(t.pk),
            },
        )
        for t in targets
    ]


def card_with_flags(viewer: CandidateProfile, target: CandidateProfile) -> dict:
    return cards_with_flags(viewer, [target])[0]


def visible_target(viewer: CandidateProfile, profile_id) -> CandidateProfile:
    """A target the viewer may look at: mutually eligible, or already in an interest or
    connection with the viewer (so history stays readable). Otherwise 404."""
    target = CandidateProfile.objects.select_related("privacy").filter(pk=profile_id).first()
    if target is None or target.pk == viewer.pk:
        raise Http404
    if is_eligible(viewer, target) or relationship_level(viewer, target) != "members":
        return target
    raise Http404


class TargetSerializer(serializers.Serializer):
    profile_id = serializers.UUIDField()
    note = serializers.CharField(max_length=300, required=False, allow_blank=True, default="")


@extend_schema(tags=["discovery"])
class SearchView(APIView):
    permission_classes = [IsCandidate]

    def get(self, request):
        viewer = me(request)
        params = SearchSerializer(data=request.query_params)
        params.is_valid(raise_exception=True)
        entitlements.check_search_filters(viewer, params.validated_data)
        results = eligible_profiles_for(viewer, search_q(params.validated_data))
        return paginate(request, self, results, render_page=lambda page: cards_with_flags(viewer, page))


@extend_schema(tags=["discovery"])
class MemberProfileView(APIView):
    permission_classes = [IsCandidate]

    def get(self, request, profile_id):
        viewer = me(request)
        prefs = ensure_can_discover(viewer)
        target = visible_target(viewer, profile_id)
        RecentlyViewed.objects.update_or_create(
            viewer=viewer, profile=target, defaults={"last_viewed_at": timezone.now()}
        )
        card = card_with_flags(viewer, target)
        card["compatibility"] = explain(prefs, card)
        return ok(card)


@extend_schema(tags=["discovery"])
class RecommendationsView(APIView):
    """Ranked, explained recommendations within the viewer's mutual eligibility (PRD §12, D-10).
    Each card carries `reasons` and `compatibility`; no numeric score is returned."""

    permission_classes = [IsCandidate]

    def get(self, request):
        viewer = me(request)
        return ok(recommend(viewer, lambda profiles: cards_with_flags(viewer, profiles)))


@extend_schema(tags=["discovery"])
class RecentlyViewedView(APIView):
    """The viewer's own recently viewed profiles, newest first. A profile that is no longer
    mutually eligible (hidden, paused, blocked, preferences changed) drops out of the list."""

    permission_classes = [IsCandidate]

    def get(self, request):
        viewer = me(request)
        ensure_can_discover(viewer)
        rows = list(
            RecentlyViewed.objects.filter(viewer=viewer)
            .order_by("-last_viewed_at")
            .values_list("profile_id", "last_viewed_at")[: ps.get("discovery.recently_viewed_max")]
        )
        seen = dict(rows)
        visible = {p.pk: p for p in eligible_profiles_for(viewer, Q(pk__in=seen))}
        ordered = [visible[pk] for pk, _at in rows if pk in visible]

        def render(page):
            cards = cards_with_flags(viewer, page)
            for card, profile in zip(cards, page, strict=True):
                card["viewed_at"] = iso(seen[profile.pk])
            return cards

        return paginate(request, self, ordered, render_page=render)

    def delete(self, request):
        deleted, _detail = RecentlyViewed.objects.filter(viewer=me(request)).delete()
        return ok({"deleted": deleted}, _("Your recently viewed list was cleared."))


class CompareSerializer(serializers.Serializer):
    ids = serializers.CharField(max_length=200)

    def validate_ids(self, value):
        try:
            ids = list(dict.fromkeys(uuid.UUID(part.strip()) for part in value.split(",") if part.strip()))
        except ValueError as exc:
            raise serializers.ValidationError(_("Give profile IDs separated by commas.")) from exc
        limit = ps.get("discovery.compare_max")
        if not 2 <= len(ids) <= limit:
            raise serializers.ValidationError(
                _("Choose between 2 and {max} profiles to compare.").format(max=limit)
            )
        return ids


@extend_schema(tags=["discovery"])
class CompareView(APIView):
    """Side-by-side cards for 2-3 profiles the viewer may see, each with the compatibility
    explanation against the viewer's own preferences (PRD §3 "profile comparison")."""

    permission_classes = [IsCandidate]

    def get(self, request):
        viewer = me(request)
        prefs = ensure_can_discover(viewer)
        params = CompareSerializer(data=request.query_params)
        params.is_valid(raise_exception=True)
        targets = [visible_target(viewer, pk) for pk in params.validated_data["ids"]]
        cards = cards_with_flags(viewer, targets)
        for card in cards:
            card["compatibility"] = explain(prefs, card)
        return ok(cards)


@extend_schema(tags=["interests"])
class InterestListView(APIView):
    permission_classes = [IsCandidate]

    def get(self, request):
        viewer = me(request)
        services.expire_stale_interests()
        box = request.query_params.get("box", "all")
        qs = InterestRequest.objects.select_related("from_profile", "to_profile").order_by("-created_at")
        if box == "received":
            qs = qs.filter(to_profile=viewer).exclude(status__in=["awaiting_candidate", "discarded"])
        elif box == "sent":
            qs = qs.filter(from_profile=viewer)
        elif box == "awaiting":
            qs = qs.filter(from_profile=viewer, status=InterestRequest.Status.AWAITING_CANDIDATE)
        else:
            # Interests a guardian prepared are never shown to the other side until approved.
            qs = qs.filter(
                Q(from_profile=viewer)
                | (Q(to_profile=viewer) & ~Q(status__in=["awaiting_candidate", "discarded"]))
            )
        return paginate(request, self, qs, render_page=lambda page: interest_page(page, viewer))

    def post(self, request):
        viewer = me(request)
        ser = TargetSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        target = visible_target(viewer, ser.validated_data["profile_id"])
        interest = services.send_interest(viewer, target, actor=request.user, request=request)
        return ok(interest_data(interest, viewer), status=201)


def _interest(request, interest_id, *, side: str) -> tuple[InterestRequest, CandidateProfile]:
    viewer = me(request)
    filt = {"from_profile": viewer} if side == "sender" else {"to_profile": viewer}
    interest = (
        InterestRequest.objects.select_related("from_profile", "to_profile")
        .filter(pk=interest_id, **filt)
        .first()
    )
    if interest is None or (side == "recipient" and interest.status in ("awaiting_candidate", "discarded")):
        raise Http404
    return interest, viewer


@extend_schema(tags=["interests"])
class InterestActionView(APIView):
    """accept / decline: recipient only. withdraw / approve / discard: sender only."""

    permission_classes = [IsCandidate]
    ACTIONS = {
        "accept": "recipient",
        "decline": "recipient",
        "withdraw": "sender",
        "approve": "sender",
        "discard": "sender",
    }

    def post(self, request, interest_id, action):
        if action not in self.ACTIONS:
            raise Http404
        interest, viewer = _interest(request, interest_id, side=self.ACTIONS[action])
        if action in ("accept", "decline"):
            services.respond(interest, actor=request.user, accept=action == "accept", request=request)
        elif action == "withdraw":
            services.withdraw(interest, actor=request.user, request=request)
        elif action == "approve":
            services.approve_prepared(interest, actor=request.user, request=request)
        else:
            services.discard_prepared(interest, actor=request.user, request=request)
        interest.refresh_from_db()
        return ok(interest_data(interest, viewer))


@extend_schema(tags=["interests"])
class ConnectionListView(APIView):
    permission_classes = [IsCandidate]

    def get(self, request):
        viewer = me(request)
        qs = MatchConnection.objects.filter(
            Q(profile_a=viewer) | Q(profile_b=viewer), status="active"
        ).select_related("profile_a__owner_user", "profile_b__owner_user")

        return paginate(
            request, self, qs.order_by("-created_at"), render_page=lambda page: connection_page(page, viewer)
        )


@extend_schema(tags=["interests"])
class ConnectionEndView(APIView):
    permission_classes = [IsCandidate]

    def post(self, request, connection_id):
        viewer = me(request)
        connection = (
            MatchConnection.objects.filter(pk=connection_id)
            .filter(Q(profile_a=viewer) | Q(profile_b=viewer))
            .select_related("profile_a__owner_user", "profile_b__owner_user")
            .first()
        )
        if connection is None:
            raise Http404
        services.end_connection(connection, viewer, actor=request.user, request=request)
        return ok({"id": str(connection.pk), "status": "ended"}, _("The connection has ended."))


def connection_page(connections, viewer) -> list[dict]:
    """Phase 7: each row carries the conversation opened by the mutual connection. Contact
    sharing is not available (D-11 open)."""
    from core import features
    from matchmaking.eligibility import blocked_ids
    from messaging.models import Conversation
    from messaging.services import eligible, open_for_connection

    others = [c.profile_b if c.profile_a_id == viewer.pk else c.profile_a for c in connections]
    preload_member_cards(others)
    messaging_on = features.enabled("messaging")
    blocked = blocked_ids(viewer)
    convs = {conv.connection_id: conv for conv in Conversation.objects.filter(connection__in=connections)}
    rows = []
    for c, other in zip(connections, others, strict=True):
        conversation = convs.get(c.pk) or open_for_connection(c)
        conversation.connection = c
        rows.append(
            {
                "id": str(c.pk),
                "since": iso(c.created_at),
                "chat_available": messaging_on and eligible(conversation, viewer, blocked=blocked),
                "conversation_id": str(conversation.pk),
                "profile": member_card(other, level="after_mutual"),
            }
        )
    return rows


def interest_page(interests, viewer) -> list[dict]:
    others = [i.to_profile if i.from_profile_id == viewer.pk else i.from_profile for i in interests]
    preload_member_cards(others)
    rel = Relations(viewer, others)
    return [interest_data(i, viewer, relations=rel) for i in interests]


def shortlist_data(entry: Shortlist, viewer, relations: Relations | None = None) -> dict:
    level = relations.level(entry.profile) if relations else relationship_level(viewer, entry.profile)
    return {
        "id": str(entry.pk),
        "note": entry.note,
        "added_by": "self" if entry.added_by_id == viewer.owner_user_id else entry.added_by.full_name,
        "created_at": iso(entry.created_at),
        "profile": member_card(entry.profile, level=level),
    }


def shortlist_page(entries, viewer) -> list[dict]:
    profiles = [e.profile for e in entries]
    preload_member_cards(profiles)
    rel = Relations(viewer, profiles)
    return [shortlist_data(e, viewer, rel) for e in entries]


@extend_schema(tags=["shortlist"])
class ShortlistView(APIView):
    permission_classes = [IsCandidate]

    def get(self, request):
        viewer = me(request)
        qs = Shortlist.objects.filter(owner_profile=viewer).select_related("profile", "added_by")
        return paginate(request, self, qs, render_page=lambda page: shortlist_page(page, viewer))

    def post(self, request):
        viewer = me(request)
        ser = TargetSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        target = visible_target(viewer, ser.validated_data["profile_id"])
        entry = services.add_to_shortlist(viewer, target, actor=request.user, note=ser.validated_data["note"])
        return ok(shortlist_data(entry, viewer), status=201)


@extend_schema(tags=["shortlist"])
class ShortlistEntryView(APIView):
    permission_classes = [IsCandidate]

    def delete(self, request, entry_id):
        deleted, _ = Shortlist.objects.filter(pk=entry_id, owner_profile=me(request)).delete()
        if not deleted:
            raise Http404
        return ok(None)


@extend_schema(tags=["discovery"])
class BlockView(APIView):
    permission_classes = [IsCandidate]

    def post(self, request):
        viewer = me(request)
        ser = TargetSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        target = CandidateProfile.objects.filter(pk=ser.validated_data["profile_id"]).first()
        if target is None:
            raise Http404
        services.block(viewer, target, actor=request.user, request=request)
        return ok(None)
