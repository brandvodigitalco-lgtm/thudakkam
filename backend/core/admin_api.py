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
    """Live counts from the database (no sample numbers). Recent admin actions are included only
    for admins who may read the audit log."""

    permission_classes = [HasAdminPermission("dashboard.view")]

    def get(self, request):
        from authentication.admin_permissions import admin_permissions_for
        from authentication.models import AccountDeletionRequest
        from brokers.models import BrokerProfile, BrokerReport
        from candidates.models import CandidateProfile, ProfilePhoto
        from moderation.models import Report
        from notifications.models import Notification
        from payments.models import PaymentOrder
        from subscriptions.models import Subscription
        from support.models import SupportCase
        from verification.models import VerificationCase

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
        profiles = dict(
            CandidateProfile.objects.values_list("status").annotate(n=Count("id")).values_list("status", "n")
        )
        data = {
            "users_total": sum(by_status.values()),
            "users_by_status": by_status,
            "users_by_role": by_role,
            "members": {
                "candidates": by_role.get("candidate", 0),
                "guardians": by_role.get("guardian", 0),
                "brokers": by_role.get("broker_owner", 0),
            },
            "accounts": {k: by_status.get(k, 0) for k in ("active", "suspended", "deactivated", "deleted")},
            "profiles_by_status": profiles,
            "queues": {
                "profiles_pending": profiles.get("submitted", 0),
                "photos_pending": ProfilePhoto.objects.filter(moderation_status="pending").count(),
                "verification_pending": VerificationCase.objects.filter(status="pending").count(),
                "verification_unassigned": VerificationCase.objects.filter(
                    status="pending", assigned_to__isnull=True
                ).count(),
                "reports_open": Report.objects.filter(status__in=Report.OPEN_STATUSES).count(),
                "broker_reports_open": BrokerReport.objects.filter(status__in=["open", "reviewing"]).count(),
                "broker_applications_pending": BrokerProfile.objects.filter(
                    status="pending", submitted_at__isnull=False
                ).count(),
                "support_unresolved": SupportCase.objects.filter(
                    status__in=SupportCase.OPEN_STATUSES
                ).count(),
                "support_unassigned": SupportCase.objects.filter(
                    status__in=SupportCase.OPEN_STATUSES, assigned_to__isnull=True
                ).count(),
                "deletion_requests_pending": AccountDeletionRequest.objects.filter(status="pending").count(),
            },
            "rejected": {
                "profiles": profiles.get("rejected", 0),
                "verification": VerificationCase.objects.filter(status="rejected").count(),
                "brokers": BrokerProfile.objects.filter(status="rejected").count(),
            },
            "subscriptions": {
                "active_paid": Subscription.objects.filter(status="active", plan__is_free=False).count(),
                "pending": Subscription.objects.filter(status="pending").count(),
            },
            "exceptions": {
                "payments_failed_30d": PaymentOrder.objects.filter(
                    status="failed", updated_at__gte=now - timedelta(days=30)
                ).count(),
                "payments_stuck_pending_24h": PaymentOrder.objects.filter(
                    status="pending", created_at__lt=now - timedelta(hours=24)
                ).count(),
                "notification_failures_7d": Notification.objects.filter(
                    created_at__gte=now - timedelta(days=7)
                )
                .exclude(failed_channels=[])
                .count(),
            },
            "registrations_last_7_days": User.objects.filter(created_at__gte=now - timedelta(days=7)).count(),
            "registrations_last_30_days": User.objects.filter(
                created_at__gte=now - timedelta(days=30)
            ).count(),
            "generated_at": now,
        }
        if "audit.view" in admin_permissions_for(request.user):
            privileged = models.AuditLog.objects.filter(
                action__startswith="admin."
            ) | models.AuditLog.objects.filter(
                actor_role__regex=r"(moderator|verification_officer|support_admin|finance_admin|super_admin)"
            )
            data["recent_admin_actions"] = [
                {
                    "action": a.action,
                    "actor": a.actor.full_name if a.actor_id else None,
                    "target_type": a.target_type,
                    "target_id": a.target_id,
                    "occurred_at": a.occurred_at,
                }
                for a in privileged.select_related("actor").order_by("-occurred_at")[:10]
            ]
        return ok(data)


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


# Notification template overrides are stored as translations in this namespace, but they are edited
# only through /admin/notifications/templates/ (`notifications.manage`, placeholder checks, locked
# security templates). The general translations editor must not reach them.
RESERVED_TRANSLATION_NAMESPACES = frozenset({"notifications"})


class TranslationSerializer(ReasonMixin, serializers.ModelSerializer):
    def validate_namespace(self, value):
        if value in RESERVED_TRANSLATION_NAMESPACES:
            raise serializers.ValidationError(_("Edit notification texts on the Notifications page."))
        return value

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
        qs = models.TranslationString.objects.exclude(namespace__in=RESERVED_TRANSLATION_NAMESPACES).order_by(
            "namespace", "key"
        )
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
    queryset = models.TranslationString.objects.exclude(namespace__in=RESERVED_TRANSLATION_NAMESPACES)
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


def _settings_payload(user) -> dict:
    is_super = "super_admin" in user.role_codes
    items = []
    for key, default in ps.DEFAULTS.items():
        items.append(
            {
                "key": key,
                "group": ps.group_of(key),
                "type": type(default).__name__,
                "value": ps.get(key),
                "default": default,
                "editable": is_super or not ps.super_admin_only(key),
                "choices": sorted(ps.ALLOWED_VALUES[key]) if key in ps.ALLOWED_VALUES else None,
            }
        )
    return {"values": ps.all_settings(), "defaults": ps.DEFAULTS, "items": items}


def apply_settings(
    values: dict, *, user, reason_code: str, reason_text: str, request, rollback_of=None
) -> None:
    """Validate every value first, then save them together with history and audit entries.
    No secret, credential or infrastructure value is a platform setting, so none can be exposed."""
    errors = {}
    is_super = "super_admin" in user.role_codes
    for key, value in values.items():
        if ps.super_admin_only(key) and not is_super and key in ps.DEFAULTS:
            errors[key] = [str(_("Only a super admin can change this setting."))]
            continue
        try:
            ps.validate(key, value)
        except ps.SettingError as exc:
            errors[key] = [str(exc)]
    if errors:
        raise serializers.ValidationError({"values": errors})
    with transaction.atomic():
        for key, value in values.items():
            before = ps.set_value(key, value, user=user)
            if before == value:
                continue
            models.SettingChange.objects.create(
                key=key,
                before=before,
                after=value,
                changed_by=user,
                reason_code=reason_code,
                reason_text=reason_text,
                rollback_of=rollback_of,
            )
            audit(
                "admin.setting_rolled_back" if rollback_of else "admin.setting_updated",
                actor=user,
                actor_role=_actor_role(user),
                target_type="platform_setting",
                target_id=key,
                reason_code=reason_code,
                reason_text=reason_text,
                before={"value": before},
                after={"value": value},
                request=request,
            )


class AdminSettings(generics.GenericAPIView):
    permission_classes = [HasAdminPermission("settings.manage")]

    def get(self, request):
        return ok(_settings_payload(request.user))

    @extend_schema(request=SettingsUpdateSerializer)
    def patch(self, request):
        ser = SettingsUpdateSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        apply_settings(
            ser.validated_data["values"],
            user=request.user,
            reason_code=ser.validated_data["reason_code"],
            reason_text=ser.validated_data.get("reason_text", ""),
            request=request,
        )
        return ok(_settings_payload(request.user), _("Settings saved."))


def _change_row(c) -> dict:
    return {
        "id": str(c.id),
        "key": c.key,
        "before": c.before,
        "after": c.after,
        "changed_by": c.changed_by.full_name if c.changed_by_id else None,
        "reason_code": c.reason_code,
        "reason_text": c.reason_text,
        "rollback_of": str(c.rollback_of) if c.rollback_of else None,
        "created_at": c.created_at,
    }


class AdminSettingHistory(generics.GenericAPIView):
    permission_classes = [HasAdminPermission("settings.manage")]

    def get(self, request):
        from core.pagination import paginate

        qs = models.SettingChange.objects.select_related("changed_by").order_by("-created_at")
        if key := request.query_params.get("key"):
            qs = qs.filter(key=key)
        return paginate(request, self, qs, _change_row)


class RollbackSerializer(serializers.Serializer):
    reason_text = serializers.CharField(max_length=2000)


class AdminSettingRollback(generics.GenericAPIView):
    """Restore the value a setting had before one recorded change (validated like any edit)."""

    permission_classes = [HasAdminPermission("settings.manage")]

    @extend_schema(request=RollbackSerializer)
    def post(self, request, pk):
        ser = RollbackSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        change = models.SettingChange.objects.filter(pk=pk).first()
        if change is None:
            raise AppError(_("Not found."), code="not_found", status_code=404)
        if change.key not in ps.DEFAULTS:
            raise Conflict(_("This setting no longer exists."), code="invalid_state")
        if ps.get(change.key) != change.after:
            raise Conflict(
                _("The setting has changed since then. Roll back the latest change first."),
                code="stale_change",
            )
        apply_settings(
            {change.key: change.before},
            user=request.user,
            reason_code="rollback",
            reason_text=ser.validated_data["reason_text"],
            request=request,
            rollback_of=change.id,
        )
        return ok(_settings_payload(request.user), _("The previous value has been restored."))
