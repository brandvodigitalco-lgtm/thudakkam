"""Moderator review of submitted profiles and uploaded photos (/api/v1/admin/...).
Moderators see profile fields and photos needed for review — never credentials."""

from django.http import FileResponse, Http404
from django.utils.translation import gettext_lazy as _
from drf_spectacular.utils import extend_schema
from rest_framework import serializers
from rest_framework.views import APIView

from authentication.permissions import HasAdminRole
from candidates import services
from candidates.models import CandidateProfile, ProfilePhoto
from candidates.serializers import photo_data, profile_data
from core.audit import audit
from core.exceptions import AppError
from core.pagination import paginate
from core.responses import ok

MODERATOR = HasAdminRole("moderator")


class DecisionSerializer(serializers.Serializer):
    decision = serializers.CharField(max_length=20)
    reason = serializers.CharField(max_length=500, required=False, allow_blank=True, default="")


@extend_schema(tags=["admin"])
class AdminProfileList(APIView):
    permission_classes = [MODERATOR]

    def get(self, request):
        qs = CandidateProfile.objects.order_by("submitted_at", "created_at")
        qs = qs.filter(status=request.query_params.get("status", CandidateProfile.Status.SUBMITTED))
        return paginate(request, self, qs, profile_data)


@extend_schema(tags=["admin"])
class AdminProfileDecision(APIView):
    permission_classes = [MODERATOR]

    def post(self, request, pk):
        profile = CandidateProfile.objects.filter(pk=pk).first()
        if profile is None:
            raise Http404
        ser = DecisionSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        services.moderate_profile(profile, actor=request.user, request=request, **ser.validated_data)
        return ok(profile_data(profile))


@extend_schema(tags=["admin"])
class AdminPhotoList(APIView):
    permission_classes = [MODERATOR]

    def get(self, request):
        qs = ProfilePhoto.objects.select_related("profile").order_by("created_at")
        qs = qs.filter(moderation_status=request.query_params.get("status", ProfilePhoto.Moderation.PENDING))
        return paginate(
            request, self, qs, lambda p: {**photo_data(p), "profile_code": p.profile.profile_code}
        )


@extend_schema(tags=["admin"])
class AdminPhotoDecision(APIView):
    permission_classes = [MODERATOR]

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
            actor_role="moderator",
            target=photo,
            before={"status": before},
            after={"status": photo.moderation_status},
            reason_text=ser.validated_data["reason"],
            request=request,
        )
        return ok(photo_data(photo))


@extend_schema(tags=["admin"])
class AdminPhotoFile(APIView):
    permission_classes = [MODERATOR]

    def get(self, request, pk):
        photo = ProfilePhoto.objects.filter(pk=pk).first()
        if photo is None:
            raise Http404
        audit(
            "photo.viewed_by_staff", actor=request.user, actor_role="moderator", target=photo, request=request
        )
        response = FileResponse(photo.image.open("rb"), content_type=photo.content_type)
        response["Cache-Control"] = "private, no-store"
        return response
