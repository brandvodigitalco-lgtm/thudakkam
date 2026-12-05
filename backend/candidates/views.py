"""Candidate-owned profile endpoints (/api/v1/candidate/...) and the shared photo endpoint.
Every view acts on request.user's own profile — there is no profile ID to tamper with."""

from django.http import FileResponse, Http404
from django.utils.translation import gettext_lazy as _
from drf_spectacular.utils import extend_schema
from rest_framework.parsers import MultiPartParser
from rest_framework.permissions import IsAuthenticated
from rest_framework.views import APIView

from authentication.permissions import IsCandidate
from candidates import fields as F
from candidates import photos as photo_service
from candidates import services
from candidates.models import CandidateProfile, ProfileChange, ProfilePhoto
from candidates.serializers import (
    LEVELS,
    PreferencesWriteSerializer,
    PrivacySerializer,
    ProfileWriteSerializer,
    photo_data,
    preferences_data,
    profile_data,
)
from core import platform_settings as ps
from core.audit import audit
from core.exceptions import AppError
from core.models import ConsentRecord
from core.pagination import paginate
from core.responses import ok


def own_profile(request) -> CandidateProfile:
    return services.get_or_create_profile(request.user)


def change_data(c: ProfileChange) -> dict:
    return {
        "id": str(c.pk),
        "area": c.area,
        "section": c.section,
        "field": c.field,
        "old_value": c.old_value,
        "new_value": c.new_value,
        "actor_role": c.actor_role,
        "changed_by": c.changed_by.full_name,
        "via_suggestion": c.suggestion_id is not None,
        "created_at": c.created_at.isoformat(),
    }


def own_profile_data(profile) -> dict:
    """The owner's view: the full profile plus what the editor needs to guide them. Approval
    and "looking for" are separate: a profile can be approved without it, but cannot take part
    in discovery until it is set (D-10)."""
    data = profile_data(profile)
    data["editable_sections"] = list(F.SECTIONS)
    data["missing_for_submission"] = [
        f for f in F.REQUIRED_FOR_SUBMISSION if getattr(profile, f) in (None, "")
    ]
    data["looking_for_set"] = bool(services.preferences_of(profile).seeking_genders)
    return data


@extend_schema(tags=["candidate"])
class ProfileView(APIView):
    permission_classes = [IsCandidate]

    def get(self, request):
        return ok(own_profile_data(own_profile(request)))

    def patch(self, request):
        profile = own_profile(request)
        ser = ProfileWriteSerializer(data=request.data, partial=True, instance_profile=profile)
        ser.is_valid(raise_exception=True)
        services.update_profile(
            profile,
            ser.validated_data,
            actor=request.user,
            actor_role="candidate",
            expected_version=request.data.get("version"),
            request=request,
        )
        return ok(own_profile_data(profile))


@extend_schema(tags=["candidate"])
class ProfileSubmitView(APIView):
    permission_classes = [IsCandidate]

    def post(self, request):
        profile = services.submit_profile(own_profile(request), actor=request.user, request=request)
        return ok(own_profile_data(profile))


@extend_schema(tags=["candidate"])
class ProfilePauseView(APIView):
    """POST pause / resume. Candidate-only: guardians and brokers have no route to this."""

    permission_classes = [IsCandidate]
    ACTIONS = {"pause": services.pause_profile, "resume": services.resume_profile}

    def post(self, request, action):
        if action not in self.ACTIONS:
            raise Http404
        profile = self.ACTIONS[action](own_profile(request), actor=request.user, request=request)
        return ok(own_profile_data(profile))


@extend_schema(tags=["candidate"])
class ProfileHistoryView(APIView):
    permission_classes = [IsCandidate]

    def get(self, request):
        qs = (
            ProfileChange.objects.filter(profile=own_profile(request))
            .select_related("changed_by")
            .order_by("-created_at")
        )
        return paginate(request, self, qs, change_data)


@extend_schema(tags=["candidate"])
class PreferencesView(APIView):
    permission_classes = [IsCandidate]

    def get(self, request):
        return ok(preferences_data(services.preferences_of(own_profile(request))))

    def patch(self, request):
        prefs = services.preferences_of(own_profile(request))
        ser = PreferencesWriteSerializer(data=request.data, partial=True, instance_prefs=prefs)
        ser.is_valid(raise_exception=True)
        services.update_preferences(
            prefs,
            ser.validated_data,
            actor=request.user,
            actor_role="candidate",
            expected_version=request.data.get("version"),
            request=request,
        )
        return ok(preferences_data(prefs))


@extend_schema(tags=["candidate"])
class PrivacyView(APIView):
    """Candidate-only by construction: no guardian route exists for privacy settings."""

    permission_classes = [IsCandidate]

    def get(self, request):
        return ok(PrivacySerializer(services.privacy_of(own_profile(request))).data)

    def patch(self, request):
        profile = own_profile(request)
        privacy = services.privacy_of(profile)
        before = PrivacySerializer(privacy).data
        ser = PrivacySerializer(privacy, data=request.data, partial=True)
        ser.is_valid(raise_exception=True)
        ser.save()
        changed = sorted(k for k, v in ser.data.items() if before.get(k) != v)
        if changed:
            ConsentRecord.objects.create(
                candidate_profile_id=profile.pk,
                actor=request.user,
                grantee_type=ConsentRecord.GranteeType.PLATFORM,
                grantee_id=profile.pk,
                action=ConsentRecord.Action.MODIFIED,
                scopes=[f"privacy.{k}={ser.data[k]}" for k in changed],
                policy_version=ps.get("auth.terms_version"),
            )
            audit(
                "privacy.updated",
                actor=request.user,
                actor_role="candidate",
                target=profile,
                before=before,
                after=ser.data,
                request=request,
            )
        return ok(ser.data)


@extend_schema(tags=["candidate"])
class PhotoListView(APIView):
    permission_classes = [IsCandidate]
    parser_classes = [MultiPartParser]

    def get(self, request):
        profile = own_profile(request)
        return ok([photo_data(p) for p in profile.photos.select_related("profile")])

    def post(self, request):
        upload = request.FILES.get("image")
        if upload is None:
            raise AppError(_("Choose a photo to upload."), code="photo_missing")
        photo = photo_service.upload_photo(
            own_profile(request), upload, actor=request.user, actor_role="candidate", request=request
        )
        return ok(photo_data(photo), status=201)


def _own_photo(request, photo_id) -> ProfilePhoto:
    photo = (
        ProfilePhoto.objects.select_related("profile")
        .filter(pk=photo_id, profile__owner_user=request.user)
        .first()
    )
    if photo is None:
        raise Http404
    return photo


@extend_schema(tags=["candidate"])
class PhotoDetailView(APIView):
    permission_classes = [IsCandidate]

    def delete(self, request, photo_id):
        photo_service.delete_photo(
            _own_photo(request, photo_id), actor=request.user, actor_role="candidate", request=request
        )
        return ok(None)


@extend_schema(tags=["candidate"])
class PhotoPrimaryView(APIView):
    permission_classes = [IsCandidate]

    def post(self, request, photo_id):
        photo = _own_photo(request, photo_id)
        photo_service.set_primary(photo, actor=request.user, actor_role="candidate")
        return ok(photo_data(photo))


# ------------------------------------------------------------------ shared photo file access


def _member_may_see(viewer: CandidateProfile, photo: ProfilePhoto) -> bool:
    from matchmaking.eligibility import blocked_ids, is_eligible
    from matchmaking.services import relationship_level

    target = photo.profile
    if photo.moderation_status != ProfilePhoto.Moderation.APPROVED or target.pk in blocked_ids(viewer):
        return False
    level = relationship_level(viewer, target)
    privacy = services.privacy_of(target)
    if LEVELS[level] < LEVELS[privacy.photo_visibility]:
        return False
    return level != "members" or is_eligible(viewer, target)


def can_view_photo(user, photo: ProfilePhoto) -> bool:
    from guardians.models import CandidateGuardian, Scope

    profile = photo.profile
    if profile.owner_user_id == user.pk:
        return True
    rels = CandidateGuardian.objects.filter(
        guardian=user, status="active", candidate_profile__owner_user__status="active"
    )
    if rels.filter(
        candidate_profile=profile,
        permissions__revoked_at__isnull=True,
        permissions__scope__in=[Scope.VIEW_PROFILE, Scope.MANAGE_PHOTOS],
    ).exists():
        return True
    viewers = []
    own = CandidateProfile.objects.filter(owner_user=user).first()
    if own is not None and user.has_role("candidate"):
        viewers.append(own)
    if user.has_role("guardian"):
        viewers += [
            r.candidate_profile
            for r in rels.filter(
                permissions__revoked_at__isnull=True, permissions__scope=Scope.SEARCH_MATCHES
            ).select_related("candidate_profile")
        ]
    return any(_member_may_see(v, photo) for v in viewers)


@extend_schema(tags=["photos"])
class PhotoFileView(APIView):
    """Streams a photo after an authorisation check on every request. Unknown or forbidden
    photos both return 404. Responses are private and not cacheable by shared caches."""

    permission_classes = [IsAuthenticated]

    def get(self, request, photo_id):
        photo = ProfilePhoto.objects.select_related("profile").filter(pk=photo_id).first()
        if photo is None or not can_view_photo(request.user, photo):
            raise Http404
        response = FileResponse(photo.image.open("rb"), content_type=photo.content_type)
        response["Cache-Control"] = "private, max-age=300"
        response["X-Content-Type-Options"] = "nosniff"
        return response
