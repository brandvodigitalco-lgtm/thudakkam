"""In-app notification inbox for any signed-in user (/api/v1/notifications/). Each user sees
only their own notifications; texts are rendered in the user's language."""

from django.db.models import Q
from django.http import Http404
from django.utils import timezone
from django.utils.translation import gettext_lazy as _
from drf_spectacular.utils import extend_schema
from rest_framework import serializers
from rest_framework.permissions import IsAuthenticated
from rest_framework.views import APIView

from core.pagination import paginate
from core.responses import ok
from notifications import categories as cat
from notifications.models import Notification
from notifications.services import preferences_for, update_preferences
from notifications.templates_registry import load_overrides, render


def notification_data(n: Notification, language: str, overrides=None) -> dict:
    if overrides is None:
        overrides = load_overrides([n.title_key, n.body_key])
    return {
        "id": str(n.pk),
        "type": n.type,
        "category": n.category,
        "title": render(n.title_key, language, n.params, overrides),
        "body": render(n.body_key, language, n.params, overrides),
        "data": n.data,
        "read_at": n.read_at.isoformat() if n.read_at else None,
        "created_at": n.created_at.isoformat(),
    }


# Account-wide categories shown in every role's notification centre (Phase 7: before this, a
# guardian's or broker's centre showed only its role's types and missed sign-in alerts, billing
# and support answers).
SHARED_CATEGORIES = ("security", "account", "moderation", "billing", "support", "announcements")


def inbox(user, type_prefix: str | None = None):
    qs = Notification.objects.filter(user=user, show_in_app=True).order_by("-created_at")
    if type_prefix:
        qs = qs.filter(Q(type__startswith=type_prefix) | Q(category__in=SHARED_CATEGORIES))
    return qs


@extend_schema(tags=["notifications"])
class NotificationListView(APIView):
    permission_classes = [IsAuthenticated]
    type_prefix: str | None = None

    def get(self, request):
        qs = inbox(request.user, self.type_prefix)
        if request.query_params.get("unread") == "1":
            qs = qs.filter(read_at__isnull=True)
        category = request.query_params.get("category")
        if category in cat.CATEGORIES:
            qs = qs.filter(category=category)
        lang = request.user.preferred_language

        def render_page(page):
            overrides = load_overrides([k for n in page for k in (n.title_key, n.body_key)])
            return [notification_data(n, lang, overrides) for n in page]

        response = paginate(request, self, qs, render_page=render_page)
        response.data["meta"]["unread"] = (
            inbox(request.user, self.type_prefix).filter(read_at__isnull=True).count()
        )
        return response


@extend_schema(tags=["notifications"])
class NotificationReadView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request, notification_id):
        mine = Notification.objects.filter(pk=notification_id, user=request.user, show_in_app=True)
        updated = mine.filter(read_at__isnull=True).update(read_at=timezone.now())
        if not updated and not mine.exists():
            raise Http404
        return ok(None)


@extend_schema(tags=["notifications"])
class NotificationReadAllView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request):
        n = Notification.objects.filter(user=request.user, show_in_app=True, read_at__isnull=True).update(
            read_at=timezone.now()
        )
        return ok({"marked_read": n})


@extend_schema(tags=["notifications"])
class NotificationUnreadCountView(APIView):
    """Cheap badge count for headers."""

    permission_classes = [IsAuthenticated]

    def get(self, request):
        return ok({"unread": inbox(request.user).filter(read_at__isnull=True).count()})


def _validate_changes(raw) -> dict[str, dict[str, bool]]:
    if not isinstance(raw, dict) or not raw:
        raise serializers.ValidationError({"preferences": [_("Choose at least one change.")]})
    changes: dict[str, dict[str, bool]] = {}
    for category, channels in raw.items():
        if category not in cat.CATEGORIES or not isinstance(channels, dict):
            raise serializers.ValidationError({"preferences": [_("Unknown notification category.")]})
        for channel, value in channels.items():
            if channel not in cat.CHANNELS or not isinstance(value, bool):
                raise serializers.ValidationError({"preferences": [_("Unknown notification channel.")]})
            if cat.locked(category, channel) and value is False:
                raise serializers.ValidationError(
                    {"preferences": [_("Security and account messages cannot be switched off.")]}
                )
        changes[category] = channels
    return changes


@extend_schema(tags=["notifications"])
class NotificationPreferencesView(APIView):
    """Per-category channel choices. Essential categories keep in-app and email on; channels the
    platform cannot use right now are shown as unavailable."""

    permission_classes = [IsAuthenticated]

    def get(self, request):
        return ok(preferences_for(request.user))

    def put(self, request):
        changes = _validate_changes(request.data.get("preferences"))
        return ok(update_preferences(request.user, changes), _("Notification settings saved."))
