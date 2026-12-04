"""In-app notification inbox for any signed-in user (/api/v1/notifications/). Each user sees
only their own notifications; texts are rendered in the user's language."""

from django.http import Http404
from django.utils import timezone
from drf_spectacular.utils import extend_schema
from rest_framework.permissions import IsAuthenticated
from rest_framework.views import APIView

from core.pagination import paginate
from core.responses import ok
from notifications.models import Notification
from notifications.templates_registry import render


def notification_data(n: Notification, language: str) -> dict:
    return {
        "id": str(n.pk),
        "type": n.type,
        "title": render(n.title_key, language, n.params),
        "body": render(n.body_key, language, n.params),
        "data": n.data,
        "read_at": n.read_at.isoformat() if n.read_at else None,
        "created_at": n.created_at.isoformat(),
    }


def inbox(user, type_prefix: str | None = None):
    qs = Notification.objects.filter(user=user).order_by("-created_at")
    if type_prefix:
        qs = qs.filter(type__startswith=type_prefix)
    return qs


@extend_schema(tags=["notifications"])
class NotificationListView(APIView):
    permission_classes = [IsAuthenticated]
    type_prefix: str | None = None

    def get(self, request):
        qs = inbox(request.user, self.type_prefix)
        if request.query_params.get("unread") == "1":
            qs = qs.filter(read_at__isnull=True)
        lang = request.user.preferred_language
        response = paginate(request, self, qs, lambda n: notification_data(n, lang))
        response.data["meta"]["unread"] = (
            inbox(request.user, self.type_prefix).filter(read_at__isnull=True).count()
        )
        return response


@extend_schema(tags=["notifications"])
class NotificationReadView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request, notification_id):
        updated = Notification.objects.filter(
            pk=notification_id, user=request.user, read_at__isnull=True
        ).update(read_at=timezone.now())
        if not updated and not Notification.objects.filter(pk=notification_id, user=request.user).exists():
            raise Http404
        return ok(None)


@extend_schema(tags=["notifications"])
class NotificationReadAllView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request):
        n = Notification.objects.filter(user=request.user, read_at__isnull=True).update(
            read_at=timezone.now()
        )
        return ok({"marked_read": n})
