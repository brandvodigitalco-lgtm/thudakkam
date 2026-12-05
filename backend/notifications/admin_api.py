"""Notification templates and announcements (/api/v1/admin/notifications/...), permission
`notifications.manage`. Overrides are stored as TranslationString(namespace="notifications") and
must keep the same {placeholders} as the built-in text, so a template can never break or leak
other parameters."""

import string

from django.db import transaction
from django.utils import translation
from django.utils.translation import gettext_lazy as _
from drf_spectacular.utils import extend_schema
from rest_framework import serializers
from rest_framework.views import APIView

from authentication.models import PRIVILEGED_ROLES, User
from authentication.permissions import HasAdminPermission
from core.audit import audit
from core.exceptions import AppError
from core.models import TranslationString
from core.pagination import paginate
from core.responses import ok
from notifications.models import Announcement, Notification
from notifications.templates_registry import TEMPLATES

MANAGE = HasAdminPermission("notifications.manage")
# Internal templates that must not be edited here (OTP texts are fixed for DLT registration).
LOCKED_PREFIXES = ("otp.", "announcement.")
AUDIENCE_ROLES = {
    "all": ("candidate", "guardian", "broker_owner"),
    "candidates": ("candidate",),
    "guardians": ("guardian",),
    "brokers": ("broker_owner",),
}


def _role(user) -> str:
    return ",".join(sorted(user.role_codes.intersection(PRIVILEGED_ROLES)))


def placeholders(text: str) -> set[str]:
    return {name for _lit, name, _spec, _conv in string.Formatter().parse(text) if name}


def _builtin(key: str, language: str) -> str:
    with translation.override(language):
        return str(TEMPLATES[key])


def _template_row(key: str, overrides: dict) -> dict:
    o = overrides.get(key)
    return {
        "key": key,
        "default_en": _builtin(key, "en"),
        "default_ml": _builtin(key, "ml"),
        "override_en": o.value_en if o else None,
        "override_ml": o.value_ml if o else None,
        "placeholders": sorted(placeholders(_builtin(key, "en"))),
        "editable": not key.startswith(LOCKED_PREFIXES),
    }


@extend_schema(tags=["admin"])
class AdminNotificationTemplates(APIView):
    permission_classes = [MANAGE]

    def get(self, request):
        overrides = {t.key: t for t in TranslationString.objects.filter(namespace="notifications")}
        search = request.query_params.get("search", "").strip().lower()
        keys = [k for k in sorted(TEMPLATES) if not search or search in k.lower()]
        return ok([_template_row(k, overrides) for k in keys])


class TemplateSerializer(serializers.Serializer):
    value_en = serializers.CharField(max_length=1000, allow_blank=True)
    value_ml = serializers.CharField(max_length=1000, allow_blank=True)
    reason_text = serializers.CharField(max_length=2000)
    reset = serializers.BooleanField(required=False, default=False)


@extend_schema(tags=["admin"])
class AdminNotificationTemplate(APIView):
    permission_classes = [MANAGE]

    @extend_schema(request=TemplateSerializer)
    def put(self, request, key):
        if key not in TEMPLATES:
            raise AppError(_("Not found."), code="not_found", status_code=404)
        if key.startswith(LOCKED_PREFIXES):
            raise AppError(_("This message cannot be edited here."), code="template_locked", status_code=403)
        ser = TemplateSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        d = ser.validated_data
        existing = TranslationString.objects.filter(namespace="notifications", key=key).first()
        before = {"en": existing.value_en, "ml": existing.value_ml} if existing else None
        with transaction.atomic():
            if d["reset"]:
                if existing:
                    existing.delete()
                after = None
            else:
                expected = placeholders(_builtin(key, "en"))
                for lang in ("en", "ml"):
                    text = d[f"value_{lang}"].strip()
                    if not text:
                        raise serializers.ValidationError({f"value_{lang}": [_("Enter the text.")]})
                    try:
                        found = placeholders(text)
                    except ValueError:
                        found = None
                    if found != expected:
                        raise serializers.ValidationError(
                            {
                                f"value_{lang}": [
                                    _("Use exactly these placeholders: {names}").format(
                                        names=", ".join("{" + p + "}" for p in sorted(expected)) or "-"
                                    )
                                ]
                            }
                        )
                TranslationString.objects.update_or_create(
                    namespace="notifications",
                    key=key,
                    defaults={
                        "value_en": d["value_en"].strip(),
                        "value_ml": d["value_ml"].strip(),
                        "updated_by": request.user,
                    },
                )
                after = {"en": d["value_en"].strip(), "ml": d["value_ml"].strip()}
            audit(
                "admin.notification_template_updated",
                actor=request.user,
                actor_role=_role(request.user),
                target_type="notification_template",
                target_id=key,
                reason_text=d["reason_text"],
                before=before,
                after=after,
                request=request,
            )
        overrides = {t.key: t for t in TranslationString.objects.filter(namespace="notifications", key=key)}
        return ok(_template_row(key, overrides))


class AnnouncementSerializer(serializers.Serializer):
    audience = serializers.ChoiceField(choices=Announcement.Audience.choices)
    title_en = serializers.CharField(max_length=120)
    title_ml = serializers.CharField(max_length=120)
    body_en = serializers.CharField(max_length=1000)
    body_ml = serializers.CharField(max_length=1000)


def _announcement_row(a: Announcement) -> dict:
    return {
        "id": str(a.pk),
        "audience": a.audience,
        "title_en": a.title_en,
        "title_ml": a.title_ml,
        "body_en": a.body_en,
        "body_ml": a.body_ml,
        "recipients": a.recipients,
        "created_by": a.created_by.full_name,
        "created_at": a.created_at,
    }


@extend_schema(tags=["admin"])
class AdminAnnouncements(APIView):
    """In-app announcements to active members. No email or SMS is sent, so a mistake cannot go
    out through paid channels; members see them in their notification inbox."""

    permission_classes = [MANAGE]

    def get(self, request):
        qs = Announcement.objects.select_related("created_by").order_by("-created_at")
        return paginate(request, self, qs, _announcement_row)

    @extend_schema(request=AnnouncementSerializer)
    def post(self, request):
        ser = AnnouncementSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        d = {k: v.strip() if isinstance(v, str) else v for k, v in ser.validated_data.items()}
        users = (
            User.objects.filter(
                status="active",
                user_roles__role__code__in=AUDIENCE_ROLES[d["audience"]],
                user_roles__revoked_at__isnull=True,
            )
            .distinct()
            .values_list("id", flat=True)
        )
        with transaction.atomic():
            ann = Announcement.objects.create(created_by=request.user, **d)
            params = {
                "_en": {"title": d["title_en"], "body": d["body_en"]},
                "_ml": {"title": d["title_ml"], "body": d["body_ml"]},
            }
            rows = [
                Notification(
                    user_id=uid,
                    type="announcement",
                    title_key="announcement.title",
                    body_key="announcement.body",
                    params=params,
                    data={"announcement_id": str(ann.pk)},
                    channels_sent=["in_app"],
                )
                for uid in users
            ]
            Notification.objects.bulk_create(rows, batch_size=1000)
            ann.recipients = len(rows)
            ann.save(update_fields=["recipients", "updated_at"])
            audit(
                "admin.announcement_sent",
                actor=request.user,
                actor_role=_role(request.user),
                target=ann,
                after={"audience": d["audience"], "recipients": len(rows)},
                request=request,
            )
        ann = Announcement.objects.select_related("created_by").get(pk=ann.pk)
        return ok(_announcement_row(ann), _("Announcement sent."), status=201)
