"""Moderator review of submitted profiles and uploaded photos (/api/v1/admin/...).
Moderators see profile fields and photos needed for review — never credentials."""

from django.http import FileResponse, Http404
from django.utils.translation import gettext_lazy as _
from drf_spectacular.utils import extend_schema
from rest_framework import serializers
from rest_framework.views import APIView

from authentication.models import PRIVILEGED_ROLES
from authentication.permissions import HasAdminPermission
from candidates import services
from candidates.models import CandidateProfile, ProfilePhoto
from candidates.serializers import photo_data, profile_data
from core.audit import audit
from core.exceptions import AppError
from core.pagination import paginate
from core.responses import ok

PROFILE_REVIEW = HasAdminPermission("profiles.review")
PHOTO_REVIEW = HasAdminPermission("photos.review")


def _role(user) -> str:
    return ",".join(sorted(user.role_codes.intersection(PRIVILEGED_ROLES)))


class DecisionSerializer(serializers.Serializer):
    decision = serializers.CharField(max_length=20)
    reason = serializers.CharField(max_length=500, required=False, allow_blank=True, default="")
    version = serializers.IntegerField(required=False, min_value=1)


def _queue_row(profile: CandidateProfile) -> dict:
    return {
        "id": str(profile.pk),
        "profile_code": profile.profile_code,
        "display_name": profile.display_name,
        "status": profile.status,
        "completeness_pct": profile.completeness_pct,
        "created_via": profile.created_via,
        "submitted_at": profile.submitted_at,
        "updated_at": profile.updated_at,
        "version": profile.version,
    }


def _detail(profile: CandidateProfile) -> dict:
    from candidates.duplicates import possible_duplicates
    from verification.services import status_for

    owner = profile.owner_user
    verification = status_for(owner) if owner else None
    return {
        **profile_data(profile),
        "submitted_at": profile.submitted_at,
        "approved_at": profile.approved_at,
        # Account status only — no phone, email or credentials.
        "account_status": owner.status if owner else None,
        # Identity verification is a separate status; it does not replace approval.
        "identity_verification": {"status": verification["status"], "verified": verification["verified"]}
        if verification
        else None,
        "photos": [
            {"id": str(p.pk), "moderation_status": p.moderation_status, "is_primary": p.is_primary}
            for p in profile.photos.order_by("-is_primary", "created_at")
        ],
        # A hint for the reviewer, never an automatic decision.
        "possible_duplicates": possible_duplicates(profile),
        "reviews": [
            {
                "decision": r.decision,
                "reason": r.reason,
                "reviewer": r.reviewer.full_name,
                "profile_version": r.profile_version,
                "created_at": r.created_at,
            }
            for r in profile.reviews.select_related("reviewer").order_by("-created_at")[:20]
        ],
    }


@extend_schema(tags=["admin"])
class AdminProfileList(APIView):
    permission_classes = [PROFILE_REVIEW]

    def get(self, request):
        p = request.query_params
        qs = CandidateProfile.objects.order_by("submitted_at", "created_at")
        qs = qs.filter(status=p.get("status", CandidateProfile.Status.SUBMITTED))
        if search := p.get("search", "").strip():
            qs = qs.filter(profile_code__iexact=search)
        return paginate(request, self, qs, _queue_row)


@extend_schema(tags=["admin"])
class AdminProfileDetail(APIView):
    permission_classes = [PROFILE_REVIEW]

    def get(self, request, pk):
        profile = CandidateProfile.objects.select_related("owner_user").filter(pk=pk).first()
        if profile is None:
            raise Http404
        audit(
            "profile.viewed_by_staff",
            actor=request.user,
            actor_role=_role(request.user),
            target=profile,
            request=request,
        )
        return ok(_detail(profile))


@extend_schema(tags=["admin"])
class AdminProfileDecision(APIView):
    permission_classes = [PROFILE_REVIEW]

    @extend_schema(request=DecisionSerializer)
    def post(self, request, pk):
        profile = CandidateProfile.objects.filter(pk=pk).first()
        if profile is None:
            raise Http404
        ser = DecisionSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        profile = services.moderate_profile(
            profile, actor=request.user, actor_role=_role(request.user), request=request, **ser.validated_data
        )
        return ok(_detail(profile))


@extend_schema(tags=["admin"])
class AdminPhotoList(APIView):
    permission_classes = [PHOTO_REVIEW]

    def get(self, request):
        qs = ProfilePhoto.objects.select_related("profile").order_by("created_at")
        qs = qs.filter(moderation_status=request.query_params.get("status", ProfilePhoto.Moderation.PENDING))
        return paginate(
            request, self, qs, lambda p: {**photo_data(p), "profile_code": p.profile.profile_code}
        )


@extend_schema(tags=["admin"])
class AdminPhotoDecision(APIView):
    permission_classes = [PHOTO_REVIEW]

    def post(self, request, pk):
        photo = ProfilePhoto.objects.select_related("profile").filter(pk=pk).first()
        if photo is None:
            raise Http404
        ser = DecisionSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        decision = ser.validated_data["decision"]
        if decision not in ("approve", "reject"):
            raise AppError(_("Choose a valid decision."), code="invalid_decision")
        before = photo.moderation_status
        photo.moderation_status = "approved" if decision == "approve" else "rejected"
        photo.save(update_fields=["moderation_status", "updated_at"])
        audit(
            f"photo.{decision}",
            actor=request.user,
            actor_role=_role(request.user),
            target=photo,
            before={"status": before},
            after={"status": photo.moderation_status},
            reason_text=ser.validated_data["reason"],
            request=request,
        )
        return ok(photo_data(photo))


@extend_schema(tags=["admin"])
class AdminPhotoFile(APIView):
    permission_classes = [PHOTO_REVIEW]

    def get(self, request, pk):
        photo = ProfilePhoto.objects.filter(pk=pk).first()
        if photo is None:
            raise Http404
        audit(
            "photo.viewed_by_staff",
            actor=request.user,
            actor_role=_role(request.user),
            target=photo,
            request=request,
        )
        response = FileResponse(photo.image.open("rb"), content_type=photo.content_type)
        response["Cache-Control"] = "private, no-store"
        return response
