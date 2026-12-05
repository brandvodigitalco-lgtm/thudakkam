"""Guardian workspace API (/api/v1/guardians/...).

Every candidate-data route calls guardians.access.authorize() with the scope it needs, so the
check is per object (relationship belongs to this guardian) and per action (scope granted and
not revoked), re-read from the database on every request. Field-level limits apply to edits.
There are deliberately no routes to accept/decline interests, read conversations, view
contact details, change privacy/consent/credentials/verification or delete the account.
"""

from django.http import Http404
from django.utils.translation import gettext_lazy as _
from drf_spectacular.utils import extend_schema
from rest_framework.parsers import JSONParser, MultiPartParser
from rest_framework.views import APIView

from authentication.permissions import IsGuardian
from candidates import fields as F
from candidates import photos as photo_service
from candidates import services as profiles
from candidates.models import CandidateProfile, ProfilePhoto
from candidates.serializers import (
    PreferencesWriteSerializer,
    ProfileWriteSerializer,
    member_card,
    photo_data,
    preferences_data,
    profile_data,
)
from core.exceptions import AppError, Forbidden
from core.pagination import paginate
from core.responses import ok
from guardians import services
from guardians.access import active_scopes, authorize
from guardians.models import (
    CandidateGuardian,
    FamilyNote,
    GuardianInvitation,
    GuardianMatchSuggestion,
    ProfileChangeSuggestion,
    Scope,
)
from guardians.serializers import (
    GuardianProfileSerializer,
    InvitationCreateSerializer,
    NoteSerializer,
    ResendSerializer,
    SuggestionCreateSerializer,
    TargetSerializer,
    change_suggestion_data,
    family_note_data,
    interest_data,
    invitation_for_guardian,
    iso,
    match_suggestion_data,
    relationship_for_guardian,
)
from matchmaking import services as matching
from matchmaking.eligibility import eligible_profiles_for, ensure_can_discover, is_eligible
from matchmaking.models import InterestRequest, Shortlist
from matchmaking.search import SearchSerializer, search_q
from matchmaking.services import relationship_level
from subscriptions import entitlements

TAG = ["guardian"]


# ------------------------------------------------------------------ guardian account


@extend_schema(tags=TAG)
class GuardianMeView(APIView):
    permission_classes = [IsGuardian]

    def get(self, request):
        gp = services.guardian_profile_of(request.user)
        data = GuardianProfileSerializer(gp).data
        data.update(phone=request.user.phone, email=request.user.email)  # the guardian's own contact
        return ok(data)

    def patch(self, request):
        gp = services.guardian_profile_of(request.user)
        ser = GuardianProfileSerializer(gp, data=request.data, partial=True)
        ser.is_valid(raise_exception=True)
        for key, value in ser.validated_data.items():
            setattr(gp, key, value)
        if "country_id" in ser.validated_data and gp.country_id:
            from core.models import Country

            if not Country.objects.filter(pk=gp.country_id, is_active=True).exists():
                raise AppError(_("Choose a valid option."), code="invalid_country")
        gp.save()
        return ok(GuardianProfileSerializer(gp).data)


@extend_schema(tags=TAG)
class GuardianOverviewView(APIView):
    permission_classes = [IsGuardian]

    def get(self, request):
        services.expire_invitations()
        rels = CandidateGuardian.objects.filter(guardian=request.user, status="active").select_related(
            "candidate_profile"
        )
        pending = GuardianInvitation.objects.filter(guardian=request.user, status="pending").count()
        return ok(
            {
                "linked_candidates": [relationship_for_guardian(r) for r in rels],
                "pending_invitations": pending,
                "pending_match_suggestions": GuardianMatchSuggestion.objects.filter(
                    suggested_by=request.user, status="pending", relationship__status="active"
                ).count(),
                "unread_notifications": request.user.notifications.filter(read_at__isnull=True).count(),
            }
        )


# ------------------------------------------------------------------ invitations


@extend_schema(tags=TAG)
class InvitationListView(APIView):
    permission_classes = [IsGuardian]

    def get(self, request):
        services.expire_invitations()
        qs = GuardianInvitation.objects.filter(guardian=request.user).order_by("-created_at")
        if status := request.query_params.get("status"):
            qs = qs.filter(status=status)
        return paginate(request, self, qs, invitation_for_guardian)

    def post(self, request):
        ser = InvitationCreateSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        inv = services.create_invitation(request.user, request=request, **ser.validated_data)
        return ok(invitation_for_guardian(inv), _("Invitation sent."), status=201)


def _own_invitation(request, invitation_id) -> GuardianInvitation:
    inv = GuardianInvitation.objects.filter(pk=invitation_id, guardian=request.user).first()
    if inv is None:
        raise Http404
    return inv


@extend_schema(tags=TAG)
class InvitationDetailView(APIView):
    permission_classes = [IsGuardian]

    def get(self, request, invitation_id):
        services.expire_invitations()
        return ok(invitation_for_guardian(_own_invitation(request, invitation_id)))


@extend_schema(tags=TAG)
class InvitationResendView(APIView):
    permission_classes = [IsGuardian]

    def post(self, request, invitation_id):
        ser = ResendSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        inv = services.resend_invitation(
            _own_invitation(request, invitation_id), contact=ser.validated_data["contact"], request=request
        )
        return ok(invitation_for_guardian(inv), _("Invitation sent again."))


@extend_schema(tags=TAG)
class InvitationCancelView(APIView):
    permission_classes = [IsGuardian]

    def post(self, request, invitation_id):
        inv = services.cancel_invitation(_own_invitation(request, invitation_id), request=request)
        return ok(invitation_for_guardian(inv))


# ------------------------------------------------------------------ linked candidates


@extend_schema(tags=TAG)
class LinkedCandidateListView(APIView):
    permission_classes = [IsGuardian]

    def get(self, request):
        qs = CandidateGuardian.objects.filter(guardian=request.user).select_related("candidate_profile")
        if request.query_params.get("include_ended") != "1":
            qs = qs.filter(status="active")
        return paginate(request, self, qs.order_by("-linked_at"), relationship_for_guardian)


@extend_schema(tags=TAG)
class LinkedCandidateDetailView(APIView):
    """Overview limited to what the granted scopes allow."""

    permission_classes = [IsGuardian]

    def get(self, request, rel_id):
        d = authorize(request.user, rel_id)
        scopes = active_scopes(d.relationship)
        data = relationship_for_guardian(d.relationship)
        profile = d.profile
        if Scope.VIEW_PROFILE in scopes:
            data["profile_summary"] = {
                "status": profile.status,
                "completeness_pct": profile.completeness_pct,
                "missing_for_submission": [
                    f for f in F.REQUIRED_FOR_SUBMISSION if getattr(profile, f) in (None, "")
                ],
            }
        if Scope.VIEW_INTEREST_STATUS in scopes:
            counts = {}
            for status in ("awaiting_candidate", "sent", "accepted", "declined"):
                counts[status] = InterestRequest.objects.filter(from_profile=profile, status=status).count()
            counts["received_open"] = InterestRequest.objects.filter(
                to_profile=profile, status="sent"
            ).count()
            counts["connections"] = services.connection_count(profile)
            data["interest_summary"] = counts
        if Scope.SUGGEST_MATCHES in scopes:
            data["suggestion_summary"] = {
                s: GuardianMatchSuggestion.objects.filter(relationship=d.relationship, status=s).count()
                for s in ("pending", "approved", "dismissed")
            }
        if Scope.MANAGE_SHORTLIST in scopes:
            data["shortlist_count"] = Shortlist.objects.filter(owner_profile=profile).count()
        return ok(data)


@extend_schema(tags=TAG)
class LeaveRelationshipView(APIView):
    permission_classes = [IsGuardian]

    def post(self, request, rel_id):
        d = authorize(request.user, rel_id)
        rel = services.end_relationship(request.user, d.relationship, by_candidate=False, request=request)
        return ok(relationship_for_guardian(rel))


# ------------------------------------------------------------------ profile assistance


@extend_schema(tags=TAG)
class DelegateProfileView(APIView):
    permission_classes = [IsGuardian]

    def get(self, request, rel_id):
        d = authorize(request.user, rel_id, Scope.VIEW_PROFILE)
        perms = active_scopes(d.relationship)
        edit = perms.get(Scope.EDIT_PROFILE)
        data = profile_data(d.profile)
        data["editable_sections"] = (
            (edit.fields or list(F.DELEGATE_EDITABLE_SECTIONS)) if edit is not None else []
        )
        return ok(data)

    def patch(self, request, rel_id):
        authorize(request.user, rel_id, Scope.VIEW_PROFILE)  # ownership first: foreign links → 404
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
                _("Only the candidate can change these details. Send a suggestion instead."),
                code="suggestion_only",
                details={"sections": sorted(sections & set(F.SUGGESTION_ONLY_SECTIONS))},
            )
        d = authorize(request.user, rel_id, Scope.EDIT_PROFILE, sections=sections)
        ser = ProfileWriteSerializer(data=payload, partial=True, instance_profile=d.profile)
        ser.is_valid(raise_exception=True)
        services.guardian_edit_profile(
            d.relationship,
            request.user,
            ser.validated_data,
            expected_version=request.data.get("version"),
            request=request,
        )
        d.profile.refresh_from_db()
        return ok(profile_data(d.profile))


@extend_schema(tags=TAG)
class DelegatePreferencesView(APIView):
    permission_classes = [IsGuardian]

    def get(self, request, rel_id):
        d = authorize(request.user, rel_id, Scope.MANAGE_PREFERENCES)
        return ok(preferences_data(profiles.preferences_of(d.profile)))

    def patch(self, request, rel_id):
        d = authorize(request.user, rel_id, Scope.MANAGE_PREFERENCES)
        prefs = profiles.preferences_of(d.profile)
        payload = {k: v for k, v in request.data.items() if k != "version"}
        ser = PreferencesWriteSerializer(data=payload, partial=True, instance_prefs=prefs)
        ser.is_valid(raise_exception=True)
        services.guardian_edit_preferences(
            d.relationship,
            request.user,
            ser.validated_data,
            expected_version=request.data.get("version"),
            request=request,
        )
        return ok(preferences_data(profiles.preferences_of(d.profile)))


@extend_schema(tags=TAG)
class DelegateSuggestionListView(APIView):
    """Suggest profile or preference changes for the candidate to accept or reject.
    Profile suggestions need view_profile; preference suggestions need manage_preferences."""

    permission_classes = [IsGuardian]

    def get(self, request, rel_id):
        d = authorize(request.user, rel_id)
        qs = ProfileChangeSuggestion.objects.filter(relationship=d.relationship).select_related(
            "suggested_by"
        )
        return paginate(request, self, qs.order_by("-created_at"), change_suggestion_data)

    def post(self, request, rel_id):
        authorize(request.user, rel_id)  # ownership first: foreign links → 404
        ser = SuggestionCreateSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        area, changes = ser.validated_data["area"], ser.validated_data["changes"]
        if area == "profile":
            d = authorize(request.user, rel_id, Scope.VIEW_PROFILE)
            unknown = [k for k in changes if k not in F.FIELD_TO_SECTION]
            if unknown:
                raise Forbidden(
                    _("These details cannot be changed here."),
                    code="field_not_editable",
                    details={"fields": unknown},
                )
            ProfileWriteSerializer(data=changes, partial=True, instance_profile=d.profile).is_valid(
                raise_exception=True
            )
        else:
            d = authorize(request.user, rel_id, Scope.MANAGE_PREFERENCES)
            unknown = [k for k in changes if k not in F.PREFERENCE_FIELDS]
            if unknown:
                raise Forbidden(
                    _("These details cannot be changed here."),
                    code="field_not_editable",
                    details={"fields": unknown},
                )
            PreferencesWriteSerializer(
                data=changes, partial=True, instance_prefs=profiles.preferences_of(d.profile)
            ).is_valid(raise_exception=True)
        suggestion = services.create_change_suggestion(
            d.relationship,
            request.user,
            area=area,
            changes=changes,
            note=ser.validated_data["note"],
            request=request,
        )
        return ok(change_suggestion_data(suggestion), status=201)


@extend_schema(tags=TAG)
class DelegateSuggestionWithdrawView(APIView):
    permission_classes = [IsGuardian]

    def post(self, request, rel_id, suggestion_id):
        d = authorize(request.user, rel_id)
        s = ProfileChangeSuggestion.objects.filter(
            pk=suggestion_id, relationship=d.relationship, suggested_by=request.user
        ).first()
        if s is None:
            raise Http404
        if s.status != ProfileChangeSuggestion.Status.PENDING:
            raise AppError(_("Only a pending suggestion can be withdrawn."), code="invalid_state")
        s.status = ProfileChangeSuggestion.Status.WITHDRAWN
        s.save(update_fields=["status", "updated_at"])
        return ok(change_suggestion_data(s))


@extend_schema(tags=TAG)
class DelegatePhotoListView(APIView):
    permission_classes = [IsGuardian]
    parser_classes = [MultiPartParser, JSONParser]

    def get(self, request, rel_id):
        try:
            d = authorize(request.user, rel_id, Scope.MANAGE_PHOTOS)
        except Forbidden:
            d = authorize(request.user, rel_id, Scope.VIEW_PROFILE)
        return ok(
            [
                {**photo_data(p), "uploaded_by_me": p.uploaded_by_id == request.user.pk}
                for p in d.profile.photos.select_related("profile")
            ]
        )

    def post(self, request, rel_id):
        d = authorize(request.user, rel_id, Scope.MANAGE_PHOTOS)
        upload = request.FILES.get("image")
        if upload is None:
            raise AppError(_("Choose a photo to upload."), code="photo_missing")
        photo = photo_service.upload_photo(
            d.profile, upload, actor=request.user, actor_role="guardian", request=request
        )
        services.record_activity(d.relationship, request.user, "photo.uploaded", target=photo)
        from notifications.services import notify

        notify(
            d.profile.owner_user,
            "guardian.profile",
            "guardian.photo.added.title",
            "guardian.photo.added.body",
            params={"name": request.user.full_name},
            data={"path": "/candidate/history"},
        )
        return ok({**photo_data(photo), "uploaded_by_me": True}, status=201)


@extend_schema(tags=TAG)
class DelegatePhotoDetailView(APIView):
    """A guardian may remove only photos they uploaded themselves; the candidate controls the rest."""

    permission_classes = [IsGuardian]

    def delete(self, request, rel_id, photo_id):
        d = authorize(request.user, rel_id, Scope.MANAGE_PHOTOS)
        photo = ProfilePhoto.objects.select_related("profile").filter(pk=photo_id, profile=d.profile).first()
        if photo is None:
            raise Http404
        if photo.uploaded_by_id != request.user.pk:
            raise Forbidden(_("You can remove only photos you uploaded."), code="not_uploader")
        photo_service.delete_photo(photo, actor=request.user, actor_role="guardian", request=request)
        services.record_activity(
            d.relationship, request.user, "photo.removed", details={"photo_id": str(photo_id)}
        )
        return ok(None)


# ------------------------------------------------------------------ matchmaking assistance


def _delegate_target(d, profile_id) -> CandidateProfile:
    target = CandidateProfile.objects.select_related("privacy").filter(pk=profile_id).first()
    if target is None or target.pk == d.profile.pk:
        raise Http404
    if is_eligible(d.profile, target) or relationship_level(d.profile, target) != "members":
        return target
    raise Http404


def _delegate_card(d, target) -> dict:
    return member_card(
        target,
        level=relationship_level(d.profile, target),
        extras={"shortlisted": Shortlist.objects.filter(owner_profile=d.profile, profile=target).exists()},
    )


@extend_schema(tags=TAG)
class DelegateSearchView(APIView):
    """Searches as the candidate: the candidate's own preferences and mutual eligibility
    (D-10) apply; a guardian can never widen them."""

    permission_classes = [IsGuardian]

    def get(self, request, rel_id):
        d = authorize(request.user, rel_id, Scope.SEARCH_MATCHES)
        params = SearchSerializer(data=request.query_params)
        params.is_valid(raise_exception=True)
        entitlements.check_search_filters(d.profile, params.validated_data)
        results = eligible_profiles_for(d.profile, search_q(params.validated_data))
        return paginate(request, self, results, lambda p: _delegate_card(d, p))


@extend_schema(tags=TAG)
class DelegateMemberProfileView(APIView):
    permission_classes = [IsGuardian]

    def get(self, request, rel_id, profile_id):
        d = authorize(request.user, rel_id, Scope.SEARCH_MATCHES)
        ensure_can_discover(d.profile)
        return ok(_delegate_card(d, _delegate_target(d, profile_id)))


@extend_schema(tags=TAG)
class DelegateMatchSuggestionListView(APIView):
    permission_classes = [IsGuardian]

    def get(self, request, rel_id):
        d = authorize(request.user, rel_id, Scope.SUGGEST_MATCHES)
        qs = GuardianMatchSuggestion.objects.filter(relationship=d.relationship).select_related(
            "suggested_profile", "candidate_profile", "suggested_by", "interest"
        )
        return paginate(request, self, qs.order_by("-created_at"), match_suggestion_data)

    def post(self, request, rel_id):
        d = authorize(request.user, rel_id, Scope.SUGGEST_MATCHES)
        ser = TargetSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        target = _delegate_target(d, ser.validated_data["profile_id"])
        s = services.suggest_match(
            d.relationship, request.user, target, note=ser.validated_data["note"], request=request
        )
        return ok(match_suggestion_data(s), status=201)


@extend_schema(tags=TAG)
class DelegateMatchSuggestionWithdrawView(APIView):
    permission_classes = [IsGuardian]

    def post(self, request, rel_id, suggestion_id):
        d = authorize(request.user, rel_id, Scope.SUGGEST_MATCHES)
        s = GuardianMatchSuggestion.objects.filter(pk=suggestion_id, relationship=d.relationship).first()
        if s is None:
            raise Http404
        return ok(match_suggestion_data(services.withdraw_match_suggestion(s, request.user)))


def _shortlist_row(entry: Shortlist, d) -> dict:
    return {
        "id": str(entry.pk),
        "note": entry.note,
        "added_by": "candidate" if entry.added_by_id == d.profile.owner_user_id else entry.added_by.full_name,
        "added_by_me": entry.added_by_id == d.relationship.guardian_id,
        "created_at": iso(entry.created_at),
        "profile": member_card(entry.profile, level=relationship_level(d.profile, entry.profile)),
    }


@extend_schema(tags=TAG)
class DelegateShortlistView(APIView):
    permission_classes = [IsGuardian]

    def get(self, request, rel_id):
        d = authorize(request.user, rel_id, Scope.MANAGE_SHORTLIST)
        qs = Shortlist.objects.filter(owner_profile=d.profile).select_related("profile", "added_by")
        return paginate(request, self, qs, lambda e: _shortlist_row(e, d))

    def post(self, request, rel_id):
        d = authorize(request.user, rel_id, Scope.MANAGE_SHORTLIST)
        ser = TargetSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        target = _delegate_target(d, ser.validated_data["profile_id"])
        entry = matching.add_to_shortlist(
            d.profile, target, actor=request.user, note=ser.validated_data["note"]
        )
        services.record_activity(
            d.relationship,
            request.user,
            "shortlist.added",
            target=entry,
            details={"profile_code": target.profile_code},
        )
        return ok(_shortlist_row(entry, d), status=201)


@extend_schema(tags=TAG)
class DelegateShortlistEntryView(APIView):
    permission_classes = [IsGuardian]

    def delete(self, request, rel_id, entry_id):
        d = authorize(request.user, rel_id, Scope.MANAGE_SHORTLIST)
        entry = Shortlist.objects.filter(pk=entry_id, owner_profile=d.profile).first()
        if entry is None:
            raise Http404
        code = entry.profile.profile_code
        entry.delete()
        services.record_activity(
            d.relationship, request.user, "shortlist.removed", details={"profile_code": code}
        )
        return ok(None)


@extend_schema(tags=TAG)
class DelegateInterestView(APIView):
    """GET: interest status (view_interest_status) — status metadata only, no conversations or
    contact details. POST: prepare an interest (send_interest) that waits for the candidate."""

    permission_classes = [IsGuardian]

    def get(self, request, rel_id):
        d = authorize(request.user, rel_id, Scope.VIEW_INTEREST_STATUS)
        from django.db.models import Q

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
        return paginate(request, self, qs, lambda i: interest_data(i, profile))

    def post(self, request, rel_id):
        d = authorize(request.user, rel_id, Scope.SEND_INTEREST)
        ser = TargetSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        target = _delegate_target(d, ser.validated_data["profile_id"])
        interest = services.prepare_interest(d.relationship, request.user, target, request=request)
        return ok(interest_data(interest, d.profile), _("Sent to the candidate for approval."), status=201)


@extend_schema(tags=TAG)
class DelegateFamilyNoteView(APIView):
    permission_classes = [IsGuardian]

    def get(self, request, rel_id):
        d = authorize(request.user, rel_id, Scope.COORDINATE_FAMILY)
        qs = FamilyNote.objects.filter(candidate_profile=d.profile).select_related("author", "about_profile")
        return paginate(request, self, qs, family_note_data)

    def post(self, request, rel_id):
        d = authorize(request.user, rel_id, Scope.COORDINATE_FAMILY)
        ser = NoteSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        about = None
        if pid := ser.validated_data.get("about_profile_id"):
            about = _delegate_target(d, pid)
        note = services.add_family_note(
            d.profile, request.user, body=ser.validated_data["body"], about_profile=about, rel=d.relationship
        )
        return ok(family_note_data(note), status=201)
