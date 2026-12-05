"""Broker workspace API (/api/v1/brokers/...).

Account routes (profile, application, plan) need only the broker_owner role. Every route that
touches clients or other members calls brokers.access (approved broker + client owned by this
broker + active link + unrevoked scope), re-read from the database on every request.
There are deliberately no routes to accept/decline interests, read conversations, change a
candidate's privacy, consent, credentials or verification, or approve a profile.
"""

from django.db.models import Q
from django.http import Http404
from django.utils.translation import gettext_lazy as _
from drf_spectacular.utils import extend_schema
from rest_framework.views import APIView

from authentication.permissions import IsBroker
from brokers import services
from brokers.access import active_scopes, authorize, require_approved_broker
from brokers.models import BrokerClient, BrokerInvitation, BrokerMatchSuggestion, BrokerScope
from brokers.serializers import (
    BrokerProfileWriteSerializer,
    CheckoutSerializer,
    InvitationCreateSerializer,
    ResendSerializer,
    TargetSerializer,
    broker_member_card,
    broker_profile_data,
    client_for_broker,
    interest_status,
    invitation_for_broker,
    plan_data,
    subscription_data,
    suggestion_for_broker,
)
from candidates import fields as F
from candidates.models import CandidateProfile
from candidates.serializers import ProfileWriteSerializer, profile_data
from core.exceptions import Forbidden
from core.pagination import paginate
from core.responses import ok
from matchmaking import services as matching
from matchmaking.eligibility import eligible_profiles_for, ensure_can_discover, is_eligible
from matchmaking.models import InterestRequest
from matchmaking.search import SearchSerializer, search_q
from payments import services as payments
from subscriptions import services as subs
from subscriptions.models import Plan

TAG = ["broker"]


# ------------------------------------------------------------------ account and application


@extend_schema(tags=TAG)
class BrokerMeView(APIView):
    permission_classes = [IsBroker]

    def get(self, request):
        return ok(broker_profile_data(services.broker_profile_of(request.user)))

    def patch(self, request):
        ser = BrokerProfileWriteSerializer(data=request.data, partial=True)
        ser.is_valid(raise_exception=True)
        bp = services.update_broker_profile(request.user, ser.validated_data, request=request)
        return ok(broker_profile_data(bp))


@extend_schema(tags=TAG)
class BrokerSubmitView(APIView):
    permission_classes = [IsBroker]

    def post(self, request):
        bp = services.submit_application(request.user, request=request)
        return ok(broker_profile_data(bp), _("Application submitted for review."))


@extend_schema(tags=TAG)
class BrokerOverviewView(APIView):
    permission_classes = [IsBroker]

    def get(self, request):
        require_approved_broker(request.user)
        services.expire_invitations()
        matching.expire_stale_interests()
        me = request.user
        clients = BrokerClient.objects.filter(broker=me, status="active")
        client_ids = list(clients.values_list("candidate_profile_id", flat=True))
        visible = list(
            clients.filter(
                permissions__scope=BrokerScope.VIEW_INTEREST_STATUS, permissions__revoked_at__isnull=True
            ).values_list("candidate_profile_id", flat=True)
        )
        plan, sub = subs.effective_plan(me)
        return ok(
            {
                "usage": services.usage(me),
                "plan": plan_data(plan) if plan else None,
                "subscription": subscription_data(sub),
                "active_clients": len(client_ids),
                "pending_invitations": BrokerInvitation.objects.filter(broker=me, status="pending").count(),
                "shared_suggestions_waiting": BrokerMatchSuggestion.objects.filter(
                    broker=me, status="shared"
                ).count(),
                # Only clients who granted view_interest_status are counted.
                "interests_needing_attention": InterestRequest.objects.filter(
                    to_profile_id__in=visible, status="sent"
                ).count(),
                "active_matches": InterestRequest.objects.filter(
                    Q(from_profile_id__in=visible) | Q(to_profile_id__in=visible), status="accepted"
                ).count(),
            }
        )


# ------------------------------------------------------------------ plan and subscription


@extend_schema(tags=TAG)
class BrokerSubscriptionView(APIView):
    permission_classes = [IsBroker]

    def get(self, request):
        plan, sub = subs.effective_plan(request.user)
        plans = Plan.objects.filter(audience=Plan.Audience.BROKER, is_active=True).prefetch_related("prices")
        pending = request.user.subscriptions.filter(status="pending").select_related("plan").first()
        return ok(
            {
                "plan": plan_data(plan) if plan else None,
                "subscription": subscription_data(sub),
                "pending_checkout": subscription_data(pending),
                "usage": services.usage(request.user),
                "available_plans": [plan_data(p) for p in plans],
            }
        )


@extend_schema(tags=TAG)
class BrokerCheckoutView(APIView):
    """Starts a provider checkout. The plan is NOT activated here: only a verified provider
    webhook activates it (payments.services.process_webhook)."""

    permission_classes = [IsBroker]

    def post(self, request):
        require_approved_broker(request.user)
        ser = CheckoutSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        order, checkout = payments.start_checkout(
            request.user, price_id=ser.validated_data["price_id"], request=request
        )
        return ok(
            {
                "order_id": str(order.pk),
                "status": order.status,
                "amount": str(order.amount),
                "currency": order.currency,
                "checkout": checkout,
            },
            _("Complete the payment on the provider page. Your plan starts once the payment is confirmed."),
            status=201,
        )


@extend_schema(tags=TAG)
class BrokerOrderView(APIView):
    permission_classes = [IsBroker]

    def get(self, request, order_id):
        order = request.user.payment_orders.filter(pk=order_id).select_related("subscription").first()
        if order is None:
            raise Http404
        return ok(
            {
                "order_id": str(order.pk),
                "status": order.status,
                "subscription_status": order.subscription.status,
            }
        )


@extend_schema(tags=TAG)
class BrokerCancelView(APIView):
    permission_classes = [IsBroker]

    def post(self, request):
        sub = subs.cancel_at_period_end(request.user, request=request)
        return ok(subscription_data(sub), _("Your plan will end at the end of the current period."))

    def delete(self, request):
        sub = subs.resume(request.user, request=request)
        return ok(subscription_data(sub))


# ------------------------------------------------------------------ invitations


def _own_invitation(request, invitation_id) -> BrokerInvitation:
    require_approved_broker(request.user)
    inv = BrokerInvitation.objects.filter(pk=invitation_id, broker=request.user).first()
    if inv is None:
        raise Http404
    return inv


@extend_schema(tags=TAG)
class InvitationListView(APIView):
    permission_classes = [IsBroker]

    def get(self, request):
        require_approved_broker(request.user)
        services.expire_invitations()
        qs = BrokerInvitation.objects.filter(broker=request.user).order_by("-created_at")
        status = request.query_params.get("status")
        if status in BrokerInvitation.Status.values:
            qs = qs.filter(status=status)
        return paginate(request, self, qs, invitation_for_broker)

    def post(self, request):
        ser = InvitationCreateSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        inv = services.create_invitation(request.user, request=request, **ser.validated_data)
        return ok(invitation_for_broker(inv), _delivery_message(inv, _("Invitation sent.")), status=201)


def _delivery_message(inv, sent_message):
    if getattr(inv, "delivered", True):
        return sent_message
    return _(
        "The invitation was saved, but the message could not be sent right now. The candidate can "
        "still see it after signing in, or you can resend it later."
    )


@extend_schema(tags=TAG)
class InvitationResendView(APIView):
    permission_classes = [IsBroker]

    def post(self, request, invitation_id):
        inv = _own_invitation(request, invitation_id)
        ser = ResendSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        inv = services.resend_invitation(inv, contact=ser.validated_data["contact"], request=request)
        return ok(invitation_for_broker(inv), _delivery_message(inv, _("Invitation sent again.")))


@extend_schema(tags=TAG)
class InvitationRevokeView(APIView):
    permission_classes = [IsBroker]

    def post(self, request, invitation_id):
        inv = services.revoke_invitation(_own_invitation(request, invitation_id), request=request)
        return ok(invitation_for_broker(inv))


# ------------------------------------------------------------------ clients


@extend_schema(tags=TAG)
class ClientListView(APIView):
    """Search (label, display name, profile code), filter by link status, paginate."""

    permission_classes = [IsBroker]

    def get(self, request):
        require_approved_broker(request.user)
        qs = (
            BrokerClient.objects.filter(broker=request.user)
            .select_related("candidate_profile")
            .order_by("-linked_at")
        )
        status = request.query_params.get("status", "active")
        if status in BrokerClient.Status.values:
            qs = qs.filter(status=status)
        q = (request.query_params.get("q") or "").strip()[:80]
        if q:
            qs = qs.filter(
                Q(client_label__icontains=q)
                | Q(candidate_profile__display_name__icontains=q)
                | Q(candidate_profile__profile_code__iexact=q)
            )
        return paginate(request, self, qs, client_for_broker)


@extend_schema(tags=TAG)
class ClientDetailView(APIView):
    permission_classes = [IsBroker]

    def get(self, request, client_id):
        d = authorize(request.user, client_id)
        scopes = active_scopes(d.client)
        data = client_for_broker(d.client, contact=BrokerScope.VIEW_CONTACT_DETAILS in scopes)
        data["activity"] = [
            {"action": a.action, "created_at": a.created_at.isoformat(), "details": a.details}
            for a in d.client.activity.filter(actor=request.user).order_by("-created_at")[:20]
        ]
        return ok(data)


@extend_schema(tags=TAG)
class ClientEndView(APIView):
    permission_classes = [IsBroker]

    def post(self, request, client_id):
        d = authorize(request.user, client_id)
        services.end_relationship(request.user, d.client, by_candidate=False, request=request)
        return ok(client_for_broker(d.client), _("You are no longer linked with this client."))


@extend_schema(tags=TAG)
class ClientProfileView(APIView):
    permission_classes = [IsBroker]

    def get(self, request, client_id):
        d = authorize(request.user, client_id, BrokerScope.VIEW_PROFILE)
        edit = active_scopes(d.client).get(BrokerScope.EDIT_PROFILE)
        data = profile_data(d.profile)
        data["editable_sections"] = (edit.fields or list(F.DELEGATE_EDITABLE_SECTIONS)) if edit else []
        return ok(data)

    def patch(self, request, client_id):
        authorize(request.user, client_id, BrokerScope.VIEW_PROFILE)  # foreign or ended links fail first
        payload = {k: v for k, v in request.data.items() if k != "version"}
        unknown = [k for k in payload if k not in F.FIELD_TO_SECTION]
        if unknown:
            raise Forbidden(
                _("These details cannot be changed here."),
                code="field_not_editable",
                details={"fields": unknown},
            )
        sections = {F.FIELD_TO_SECTION[k] for k in payload}
        if sections & set(F.SUGGESTION_ONLY_SECTIONS):
            raise Forbidden(
                _("Only the candidate can change these details."),
                code="candidate_only",
                details={"sections": sorted(sections & set(F.SUGGESTION_ONLY_SECTIONS))},
            )
        d = authorize(request.user, client_id, BrokerScope.EDIT_PROFILE, sections=sections)
        ser = ProfileWriteSerializer(data=payload, partial=True, instance_profile=d.profile)
        ser.is_valid(raise_exception=True)
        services.broker_edit_profile(
            d.client,
            request.user,
            ser.validated_data,
            expected_version=request.data.get("version"),
            request=request,
        )
        d.profile.refresh_from_db()
        return ok(profile_data(d.profile))


def _target(d, profile_id) -> CandidateProfile:
    target = CandidateProfile.objects.select_related("privacy").filter(pk=profile_id).first()
    if target is None or target.pk == d.profile.pk or not is_eligible(d.profile, target):
        raise Http404
    return target


@extend_schema(tags=TAG)
class ClientSearchView(APIView):
    """Searches as the client: the client's own preferences and the other member's
    preferences and privacy apply (Phase 2 eligibility). Results count towards the broker's
    daily profile-view cap. No export."""

    permission_classes = [IsBroker]

    def get(self, request, client_id):
        d = authorize(request.user, client_id, BrokerScope.SUGGEST_MATCHES)
        plan = subs.require_plan(request.user)
        services.throttle(request.user, "search")
        params = SearchSerializer(data=request.query_params)
        params.is_valid(raise_exception=True)
        results = eligible_profiles_for(d.profile, search_q(params.validated_data))
        response = paginate(request, self, results, lambda p: broker_member_card(d.profile, p))
        ids = [item["id"] for item in response.data["data"]]
        services.record_profile_views(request.user, plan, ids)
        return response


@extend_schema(tags=TAG)
class ClientMemberView(APIView):
    permission_classes = [IsBroker]

    def get(self, request, client_id, profile_id):
        d = authorize(request.user, client_id, BrokerScope.SUGGEST_MATCHES)
        plan = subs.require_plan(request.user)
        ensure_can_discover(d.profile)
        target = _target(d, profile_id)
        services.record_profile_views(request.user, plan, [target.pk])
        return ok(broker_member_card(d.profile, target))


@extend_schema(tags=TAG)
class ClientSuggestionListView(APIView):
    permission_classes = [IsBroker]

    def get(self, request, client_id):
        d = authorize(request.user, client_id, BrokerScope.SUGGEST_MATCHES)
        qs = (
            d.client.match_suggestions.filter(broker=request.user)
            .select_related("suggested_profile", "candidate_profile")
            .order_by("-created_at")
        )
        status = request.query_params.get("status")
        if status in BrokerMatchSuggestion.Status.values:
            qs = qs.filter(status=status)
        return paginate(request, self, qs, suggestion_for_broker)

    def post(self, request, client_id):
        d = authorize(request.user, client_id, BrokerScope.SUGGEST_MATCHES)
        ser = TargetSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        target = _target(d, ser.validated_data["profile_id"])
        s = services.save_suggestion(
            d.client, request.user, target, note=ser.validated_data["note"], request=request
        )
        return ok(suggestion_for_broker(s), _("Saved to your suggestions."), status=201)


def _own_suggestion(d, request, suggestion_id) -> BrokerMatchSuggestion:
    s = d.client.match_suggestions.filter(pk=suggestion_id, broker=request.user).first()
    if s is None:
        raise Http404
    return s


@extend_schema(tags=TAG)
class ClientSuggestionShareView(APIView):
    permission_classes = [IsBroker]

    def post(self, request, client_id, suggestion_id):
        d = authorize(request.user, client_id, BrokerScope.SUGGEST_MATCHES)
        s = services.share_suggestion(
            _own_suggestion(d, request, suggestion_id), request.user, request=request
        )
        return ok(suggestion_for_broker(s), _("Shared with your client for their decision."))


@extend_schema(tags=TAG)
class ClientSuggestionRemoveView(APIView):
    permission_classes = [IsBroker]

    def post(self, request, client_id, suggestion_id):
        d = authorize(request.user, client_id, BrokerScope.SUGGEST_MATCHES)
        s = services.remove_suggestion(_own_suggestion(d, request, suggestion_id), request.user)
        return ok(suggestion_for_broker(s))


@extend_schema(tags=TAG)
class ClientInterestView(APIView):
    """GET: interest status (view_interest_status) — metadata only. POST: submit an interest
    on the client's behalf (send_interest, explicitly granted by the candidate)."""

    permission_classes = [IsBroker]

    def get(self, request, client_id):
        d = authorize(request.user, client_id, BrokerScope.VIEW_INTEREST_STATUS)
        matching.expire_stale_interests()
        profile = d.profile
        qs = (
            InterestRequest.objects.filter(
                Q(from_profile=profile)
                | (Q(to_profile=profile) & ~Q(status__in=["awaiting_candidate", "discarded"]))
            )
            .select_related("from_profile", "to_profile")
            .order_by("-created_at")
        )
        return paginate(request, self, qs, lambda i: interest_status(i, profile))

    def post(self, request, client_id):
        d = authorize(request.user, client_id, BrokerScope.SEND_INTEREST)
        ser = TargetSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        target = _target(d, ser.validated_data["profile_id"])
        interest = services.submit_interest(d.client, request.user, target, request=request)
        return ok(
            interest_status(interest, d.profile), _("Interest sent on your client's behalf."), status=201
        )
