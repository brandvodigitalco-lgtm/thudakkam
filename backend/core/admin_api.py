"""Admin API — dashboard, audit logs, reference data, translations, CMS and platform settings."""

from datetime import timedelta

from django.db import IntegrityError, transaction
from django.db.models import Count, Q
from django.utils import timezone
from django.utils.translation import gettext_lazy as _
from drf_spectacular.utils import extend_schema
from rest_framework import generics, serializers

from authentication.models import PRIVILEGED_ROLES, User, UserRole
from authentication.permissions import HasAdminPermission
from core import models
from core import platform_settings as ps
from core.audit import audit
from core.exceptions import AppError, Conflict
from core.responses import ok

REFERENCE_MODELS = {
    "countries": models.Country,
    "locations": models.Location,
    "languages": models.Language,
    "religions": models.Religion,
    "communities": models.Community,
    "sub-communities": models.SubCommunity,
    "nakshatras": models.Nakshatra,
    "rashis": models.Rashi,
}


def _actor_role(user) -> str:
    return ",".join(sorted(user.role_codes.intersection(PRIVILEGED_ROLES)))


class ReasonMixin(serializers.Serializer):
    reason_code = serializers.CharField(max_length=60, write_only=True, required=False, default="admin_edit")
    reason_text = serializers.CharField(max_length=2000, write_only=True, required=False, allow_blank=True)


# ------------------------------------------------------------------ dashboard


class AdminDashboard(generics.GenericAPIView):
    permission_classes = [HasAdminPermission("dashboard.view")]

    def get(self, request):
        now = timezone.now()
        by_status = dict(
            User.objects.values_list("status").annotate(n=Count("id")).values_list("status", "n")
        )
        by_role = dict(
            UserRole.objects.filter(revoked_at__isnull=True)
            .values_list("role__code")
            .annotate(n=Count("id"))
            .values_list("role__code", "n")
        )
        return ok(
            {
                "users_total": sum(by_status.values()),
                "users_by_status": by_status,
                "users_by_role": by_role,
                "registrations_last_7_days": User.objects.filter(
                    created_at__gte=now - timedelta(days=7)
                ).count(),
                "registrations_last_30_days": User.objects.filter(
                    created_at__gte=now - timedelta(days=30)
                ).count(),
                "generated_at": now,
            }
        )


# ------------------------------------------------------------------ audit logs


class AuditLogSerializer(serializers.ModelSerializer):
    actor_name = serializers.CharField(source="actor.full_name", default=None, read_only=True)

    class Meta:
        model = models.AuditLog
        fields = [
            "id",
            "occurred_at",
            "actor",
            "actor_name",
            "actor_role",
            "action",
            "target_type",
            "target_id",
            "reason_code",
            "reason_text",
            "before",
            "after",
            "ip",
            "request_id",
        ]


class AdminAuditLogList(generics.ListAPIView):
    permission_classes = [HasAdminPermission("audit.view")]
    serializer_class = AuditLogSerializer

    def get_queryset(self):
        qs = models.AuditLog.objects.select_related("actor").order_by("-occurred_at")
        p = self.request.query_params
        for param, field in {
            "action": "action",
            "actor": "actor_id",
            "target_type": "target_type",
            "target_id": "target_id",
        }.items():
            if value := p.get(param):
                qs = qs.filter(**{field: value})
        if since := p.get("since"):
            qs = qs.filter(occurred_at__gte=since)
        if until := p.get("until"):
            qs = qs.filter(occurred_at__lte=until)
        return qs


# ------------------------------------------------------------------ reference data


def _reference_serializer(model):
    meta_fields = [f.name for f in model._meta.fields if f.name not in {"created_at", "updated_at"}]

    class _Serializer(ReasonMixin, serializers.ModelSerializer):
        class Meta:
            pass

    _Serializer.Meta.model = model
    _Serializer.Meta.fields = [*meta_fields, "reason_code", "reason_text"]
    _Serializer.Meta.read_only_fields = ["id"]
    return _Serializer


def _reference_model(kind: str):
    model = REFERENCE_MODELS.get(kind)
    if model is None:
        raise AppError(_("Not found."), code="not_found", status_code=404)
    return model


class AdminReferenceList(generics.GenericAPIView):
    permission_classes = [HasAdminPermission("reference.manage")]

    def get(self, request, kind: str):
        model = _reference_model(kind)
        qs = model.objects.all()
        if search := request.query_params.get("search"):
            qs = qs.filter(Q(name_en__icontains=search) | Q(name_ml__icontains=search))
        page = self.paginate_queryset(qs)
        return self.get_paginated_response(_reference_serializer(model)(page, many=True).data)

    def post(self, request, kind: str):
        model = _reference_model(kind)
        ser = _reference_serializer(model)(data=request.data)
        ser.is_valid(raise_exception=True)
        reason_code = ser.validated_data.pop("reason_code", "admin_edit")
        reason_text = ser.validated_data.pop("reason_text", "")
        with transaction.atomic():
            obj = ser.save()
            audit(
                f"admin.reference_created.{kind}",
                actor=request.user,
                actor_role=_actor_role(request.user),
                target=obj,
                reason_code=reason_code,
                reason_text=reason_text,
                after=ser.data,
                request=request,
            )
        return ok(_reference_serializer(model)(obj).data, _("Saved."), status=201)


class AdminReferenceDetail(generics.GenericAPIView):
    permission_classes = [HasAdminPermission("reference.manage")]

    def patch(self, request, kind: str, pk):
        model = _reference_model(kind)
        obj = model.objects.filter(pk=pk).first()
        if obj is None:
            raise AppError(_("Not found."), code="not_found", status_code=404)
        serializer_class = _reference_serializer(model)
        before = serializer_class(obj).data
        ser = serializer_class(obj, data=request.data, partial=True)
        ser.is_valid(raise_exception=True)
        reason_code = ser.validated_data.pop("reason_code", "admin_edit")
        reason_text = ser.validated_data.pop("reason_text", "")
        with transaction.atomic():
            obj = ser.save()
            audit(
                f"admin.reference_updated.{kind}",
                actor=request.user,
                actor_role=_actor_role(request.user),
                target=obj,
                reason_code=reason_code,
                reason_text=reason_text,
                before=before,
                after=serializer_class(obj).data,
                request=request,
            )
        return ok(serializer_class(obj).data, _("Saved."))


# ------------------------------------------------------------------ translations


class TranslationSerializer(ReasonMixin, serializers.ModelSerializer):
    class Meta:
        model = models.TranslationString
        fields = [
            "id",
            "namespace",
            "key",
            "value_en",
            "value_ml",
            "updated_at",
            "reason_code",
            "reason_text",
        ]
        read_only_fields = ["id", "updated_at"]


class AdminTranslationList(generics.ListCreateAPIView):
    permission_classes = [HasAdminPermission("content.manage")]
    serializer_class = TranslationSerializer

    def get_queryset(self):
        qs = models.TranslationString.objects.order_by("namespace", "key")
        if namespace := self.request.query_params.get("namespace"):
            qs = qs.filter(namespace=namespace)
        if search := self.request.query_params.get("search"):
            qs = qs.filter(
                Q(key__icontains=search) | Q(value_en__icontains=search) | Q(value_ml__icontains=search)
            )
        if self.request.query_params.get("missing_ml") == "true":
            qs = qs.filter(value_ml="")
        return qs

    def perform_create(self, serializer):
        reason_code = serializer.validated_data.pop("reason_code", "admin_edit")
        reason_text = serializer.validated_data.pop("reason_text", "")
        with transaction.atomic():
            obj = serializer.save(updated_by=self.request.user)
            audit(
                "admin.translation_created",
                actor=self.request.user,
                actor_role=_actor_role(self.request.user),
                target=obj,
                reason_code=reason_code,
                reason_text=reason_text,
                after={"key": f"{obj.namespace}.{obj.key}"},
                request=self.request,
            )


class AdminTranslationDetail(generics.UpdateAPIView):
    permission_classes = [HasAdminPermission("content.manage")]
    serializer_class = TranslationSerializer
    queryset = models.TranslationString.objects.all()
    http_method_names = ["patch"]

    def perform_update(self, serializer):
        before = {"value_en": serializer.instance.value_en, "value_ml": serializer.instance.value_ml}
        reason_code = serializer.validated_data.pop("reason_code", "admin_edit")
        reason_text = serializer.validated_data.pop("reason_text", "")
        with transaction.atomic():
            obj = serializer.save(updated_by=self.request.user)
            audit(
                "admin.translation_updated",
                actor=self.request.user,
                actor_role=_actor_role(self.request.user),
                target=obj,
                reason_code=reason_code,
                reason_text=reason_text,
                before=before,
                after={"value_en": obj.value_en, "value_ml": obj.value_ml},
                request=self.request,
            )


# ------------------------------------------------------------------ CMS


class CMSPageAdminSerializer(ReasonMixin, serializers.ModelSerializer):
    class Meta:
        model = models.CMSPage
        fields = [
            "id",
            "slug",
            "locale",
            "title",
            "body",
            "status",
            "version",
            "published_at",
            "updated_at",
            "reason_code",
            "reason_text",
        ]
        read_only_fields = ["id", "status", "version", "published_at", "updated_at"]
        # Version is assigned server-side; the database constraint guards uniqueness.
        validators: list = []


class AdminCMSPageList(generics.ListCreateAPIView):
    permission_classes = [HasAdminPermission("content.manage")]
    serializer_class = CMSPageAdminSerializer

    def get_queryset(self):
        qs = models.CMSPage.objects.order_by("slug", "locale", "-version")
        if slug := self.request.query_params.get("slug"):
            qs = qs.filter(slug=slug)
        return qs

    def perform_create(self, serializer):
        reason_code = serializer.validated_data.pop("reason_code", "admin_edit")
        reason_text = serializer.validated_data.pop("reason_text", "")
        slug, locale = serializer.validated_data["slug"], serializer.validated_data["locale"]
        latest = models.CMSPage.objects.filter(slug=slug, locale=locale).order_by("-version").first()
        with transaction.atomic():
            try:
                with transaction.atomic():
                    obj = serializer.save(
                        updated_by=self.request.user, version=(latest.version + 1) if latest else 1
                    )
            except IntegrityError:
                raise Conflict(_("Another edit was saved at the same time. Please try again.")) from None
            audit(
                "admin.cms_page_created",
                actor=self.request.user,
                actor_role=_actor_role(self.request.user),
                target=obj,
                reason_code=reason_code,
                reason_text=reason_text,
                after={"slug": slug, "locale": locale, "version": obj.version},
                request=self.request,
            )


class AdminCMSPagePublish(generics.GenericAPIView):
    permission_classes = [HasAdminPermission("content.manage")]

    def post(self, request, pk):
        page = models.CMSPage.objects.filter(pk=pk).first()
        if page is None:
            raise AppError(_("Not found."), code="not_found", status_code=404)
        with transaction.atomic():
            page.status = models.CMSPage.Status.PUBLISHED
            page.published_at = timezone.now()
            page.updated_by = request.user
            page.save(update_fields=["status", "published_at", "updated_by", "updated_at"])
            audit(
                "admin.cms_page_published",
                actor=request.user,
                actor_role=_actor_role(request.user),
                target=page,
                reason_code=request.data.get("reason_code", "publish"),
                request=request,
                after={"slug": page.slug, "locale": page.locale, "version": page.version},
            )
        return ok(CMSPageAdminSerializer(page).data, _("Page published."))


# ------------------------------------------------------------------ platform settings


class SettingsUpdateSerializer(serializers.Serializer):
    values = serializers.DictField()
    reason_code = serializers.CharField(max_length=60)
    reason_text = serializers.CharField(max_length=2000, required=False, allow_blank=True)


class AdminSettings(generics.GenericAPIView):
    permission_classes = [HasAdminPermission("settings.manage")]

    def get(self, request):
        return ok({"values": ps.all_settings(), "defaults": ps.DEFAULTS})

    @extend_schema(request=SettingsUpdateSerializer)
    def patch(self, request):
        ser = SettingsUpdateSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        values = ser.validated_data["values"]
        errors = {}
        for key, value in values.items():
            try:
                ps.validate(key, value)
            except ps.SettingError as exc:
                errors[key] = [str(exc)]
        if errors:
            raise serializers.ValidationError({"values": errors})
        with transaction.atomic():
            for key, value in values.items():
                before = ps.set_value(key, value, user=request.user)
                audit(
                    "admin.setting_updated",
                    actor=request.user,
                    actor_role=_actor_role(request.user),
                    target_type="platform_setting",
                    target_id=key,
                    reason_code=ser.validated_data["reason_code"],
                    reason_text=ser.validated_data.get("reason_text", ""),
                    before={"value": before},
                    after={"value": value},
                    request=request,
                )
        return ok({"values": ps.all_settings()}, _("Settings saved."))
