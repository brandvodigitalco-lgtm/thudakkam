"""Notification templates and announcements (/api/v1/admin/notifications/...), permission
`notifications.manage`. Overrides are stored as TranslationString(namespace="notifications") and
must keep the same {placeholders} as the built-in text, so a template can never break or leak
other parameters."""

import string
from datetime import timedelta

from django.conf import settings
from django.core.exceptions import ImproperlyConfigured
from django.db import transaction
from django.db.models import Count
from django.utils import timezone, translation
from django.utils.translation import gettext_lazy as _
from drf_spectacular.utils import extend_schema
from rest_framework import serializers
from rest_framework.views import APIView

from authentication.models import PRIVILEGED_ROLES
from authentication.permissions import HasAdminPermission
from core import platform_settings as ps
from core.audit import audit
from core.exceptions import AppError
from core.models import TranslationString
from core.pagination import paginate
from core.responses import ok
from notifications.announcements import audience_user_ids, publish
from notifications.models import Announcement, DeliveryAttempt, Notification
from notifications.templates_registry import TEMPLATES, render

MANAGE = HasAdminPermission("notifications.manage")
# Internal templates that must not be edited here (OTP texts are fixed for DLT registration).
LOCKED_PREFIXES = ("otp.", "announcement.")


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
    # Phase 7: optional future time; published by the `publish_due_announcements` task.
    publish_at = serializers.DateTimeField(required=False, allow_null=True)


def _announcement_row(a: Announcement) -> dict:
    return {
        "id": str(a.pk),
        "audience": a.audience,
        "title_en": a.title_en,
        "title_ml": a.title_ml,
        "body_en": a.body_en,
        "body_ml": a.body_ml,
        "recipients": a.recipients,
        "status": a.status,
        "publish_at": a.publish_at,
        "published_at": a.published_at,
        "created_by": a.created_by.full_name,
        "created_at": a.created_at,
    }


def _clean(validated: dict) -> dict:
    d = {k: v.strip() if isinstance(v, str) else v for k, v in validated.items()}
    for key in ("title_en", "title_ml", "body_en", "body_ml"):
        if not d[key]:
            raise serializers.ValidationError({key: [_("Enter the text.")]})
    return d


@extend_schema(tags=["admin"])
class AdminAnnouncements(APIView):
    """In-app announcements to active members. No email or SMS is sent, so a mistake cannot go
    out through paid channels; members see them in their notification inbox."""

    permission_classes = [MANAGE]

    def get(self, request):
        qs = Announcement.objects.select_related("created_by").order_by("-created_at")
        status = request.query_params.get("status")
        if status in Announcement.Status.values:
            qs = qs.filter(status=status)
        return paginate(request, self, qs, _announcement_row)

    @extend_schema(request=AnnouncementSerializer)
    def post(self, request):
        ser = AnnouncementSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        d = _clean(ser.validated_data)
        publish_at = d.pop("publish_at", None)
        scheduled = publish_at is not None and publish_at > timezone.now() + timedelta(minutes=1)
        if publish_at is not None and not scheduled:
            raise serializers.ValidationError(
                {"publish_at": [_("Choose a time at least 2 minutes from now.")]}
            )
        if scheduled and publish_at > timezone.now() + timedelta(days=90):
            raise serializers.ValidationError({"publish_at": [_("Choose a time within the next 90 days.")]})
        with transaction.atomic():
            # Stored as scheduled first; publish() then fills recipients and published_at.
            ann = Announcement.objects.create(
                created_by=request.user,
                status=Announcement.Status.SCHEDULED,
                publish_at=publish_at if scheduled else None,
                **d,
            )
            if not scheduled:
                publish(ann.pk)
            ann.refresh_from_db()
            audit(
                "admin.announcement_scheduled" if scheduled else "admin.announcement_sent",
                actor=request.user,
                actor_role=_role(request.user),
                target=ann,
                after={
                    "audience": ann.audience,
                    "recipients": ann.recipients,
                    "publish_at": publish_at.isoformat() if scheduled else None,
                },
                request=request,
            )
        ann = Announcement.objects.select_related("created_by").get(pk=ann.pk)
        message = _("Announcement scheduled.") if scheduled else _("Announcement sent.")
        return ok(_announcement_row(ann), message, status=201)


class CancelSerializer(serializers.Serializer):
    reason_text = serializers.CharField(max_length=2000)


@extend_schema(tags=["admin"])
class AdminAnnouncementCancel(APIView):
    """Cancel a scheduled announcement before it is published. Published ones cannot be recalled."""

    permission_classes = [MANAGE]

    @extend_schema(request=CancelSerializer)
    def post(self, request, announcement_id):
        ser = CancelSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        with transaction.atomic():
            ann = Announcement.objects.select_for_update().filter(pk=announcement_id).first()
            if ann is None:
                raise AppError(_("Not found."), code="not_found", status_code=404)
            if ann.status != Announcement.Status.SCHEDULED or ann.published_at:
                raise AppError(
                    _("Only a scheduled announcement can be cancelled."),
                    code="invalid_state",
                    status_code=409,
                )
            ann.status = Announcement.Status.CANCELLED
            ann.save(update_fields=["status", "updated_at"])
            audit(
                "admin.announcement_cancelled",
                actor=request.user,
                actor_role=_role(request.user),
                target=ann,
                reason_text=ser.validated_data["reason_text"],
                request=request,
            )
        ann = Announcement.objects.select_related("created_by").get(pk=ann.pk)
        return ok(_announcement_row(ann), _("Announcement cancelled."))


@extend_schema(tags=["admin"])
class AdminAnnouncementPreview(APIView):
    """Shows how the announcement will look in each language and how many members will get it.
    Nothing is stored or sent."""

    permission_classes = [MANAGE]

    @extend_schema(request=AnnouncementSerializer)
    def post(self, request):
        ser = AnnouncementSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        d = _clean(ser.validated_data)
        params = {
            "_en": {"title": d["title_en"], "body": d["body_en"]},
            "_ml": {"title": d["title_ml"], "body": d["body_ml"]},
        }
        return ok(
            {
                "en": {
                    "title": render("announcement.title", "en", params),
                    "body": render("announcement.body", "en", params),
                },
                "ml": {
                    "title": render("announcement.title", "ml", params),
                    "body": render("announcement.body", "ml", params),
                },
                "recipients": audience_user_ids(d["audience"]).count(),
            }
        )


# ------------------------------------------------------------------ delivery stats and providers


@extend_schema(tags=["admin"])
class AdminNotificationStats(APIView):
    """Aggregate delivery counts for the last `days` days (1-90). Counts only: no member, address,
    title or content is returned. "sent" means a provider accepted the message; "delivered" only
    appears for providers that confirm delivery; "simulated" means a development provider."""

    permission_classes = [MANAGE]

    def get(self, request):
        try:
            days = min(90, max(1, int(request.query_params.get("days", 7))))
        except ValueError:
            days = 7
        since = timezone.now() - timedelta(days=days)
        attempts = DeliveryAttempt.objects.filter(created_at__gte=since)
        by_channel: dict[str, dict[str, int]] = {}
        for row in attempts.values("channel", "status").annotate(n=Count("id")):
            by_channel.setdefault(row["channel"], {})[row["status"]] = row["n"]
        notifications = Notification.objects.filter(created_at__gte=since)
        by_category = {
            row["category"]: row["n"] for row in notifications.values("category").annotate(n=Count("id"))
        }
        failures = [
            {
                "channel": a["channel"],
                "provider": a["provider"],
                "error_code": a["error_code"],
                "type": a["notification__type"],
                "attempt": a["attempt"],
                "created_at": a["created_at"],
            }
            for a in attempts.filter(status=DeliveryAttempt.Status.FAILED)
            .order_by("-created_at")
            .values("channel", "provider", "error_code", "notification__type", "attempt", "created_at")[:50]
        ]
        stale = attempts.filter(
            status=DeliveryAttempt.Status.SENDING, created_at__lt=timezone.now() - timedelta(minutes=15)
        ).count()
        return ok(
            {
                "days": days,
                "in_app": {
                    "created": notifications.count(),
                    "read": notifications.filter(read_at__isnull=False).count(),
                    "hidden_by_preference": notifications.filter(show_in_app=False).count(),
                },
                "by_channel": by_channel,
                "by_category": by_category,
                "stuck_sending": stale,
                "recent_failures": failures,
            }
        )


def provider_status() -> list[dict]:
    from notifications.providers import email_provider_name, email_simulated, push_provider, sms_provider

    def _safe(factory):
        try:
            p = factory()
            return p.name, p.simulated, True
        except ImproperlyConfigured:
            return "", False, False

    sms_name, sms_sim, sms_ok = _safe(sms_provider)
    push_name, push_sim, push_ok = _safe(push_provider)
    return [
        {
            "channel": "in_app",
            "provider": "database",
            "configured": True,
            "simulated": False,
            "enabled": True,
            "setting": None,
        },
        {
            "channel": "email",
            "provider": email_provider_name(),
            "configured": bool(settings.EMAIL_BACKEND),
            "simulated": email_simulated(),
            "enabled": bool(ps.get("notifications.email_enabled")),
            "setting": "notifications.email_enabled",
        },
        {
            "channel": "sms",
            "provider": sms_name,
            "configured": sms_ok,
            "simulated": sms_sim,
            "enabled": bool(ps.get("notifications.sms_enabled")),
            "setting": "notifications.sms_enabled",
        },
        {
            "channel": "push",
            "provider": push_name,
            "configured": push_ok,
            "simulated": push_sim,
            "enabled": bool(ps.get("notifications.push_enabled")),
            "setting": "notifications.push_enabled",
        },
    ]


@extend_schema(tags=["admin"])
class AdminNotificationProviders(APIView):
    """Which provider each channel uses and whether it is switched on. Provider credentials are
    never returned. Switching a channel off is done through its platform setting (with a reason)."""

    permission_classes = [MANAGE]

    def get(self, request):
        return ok(provider_status())
