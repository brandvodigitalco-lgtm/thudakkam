"""Public endpoints: health checks, reference data, CMS pages and translation strings."""

from django.core.cache import cache
from django.db import connection
from django.http import JsonResponse
from django.utils.translation import get_language
from django.utils.translation import gettext_lazy as _
from django.views.decorators.http import require_safe
from drf_spectacular.utils import extend_schema
from rest_framework import generics
from rest_framework.permissions import AllowAny
from rest_framework.views import APIView

from core import models, serializers
from core.exceptions import AppError
from core.responses import ok


@require_safe
def healthz(_request):
    return JsonResponse({"status": "ok"})


@require_safe
def readyz(_request):
    checks = {}
    try:
        with connection.cursor() as cursor:
            cursor.execute("SELECT 1")
        checks["database"] = "ok"
    except Exception:  # noqa: BLE001 - report, never raise
        checks["database"] = "error"
    try:
        cache.set("readyz", "1", 5)
        checks["cache"] = "ok" if cache.get("readyz") == "1" else "error"
    except Exception:  # noqa: BLE001
        checks["cache"] = "error"
    healthy = all(v == "ok" for v in checks.values())
    return JsonResponse(
        {"status": "ok" if healthy else "degraded", "checks": checks}, status=200 if healthy else 503
    )


class ReferenceListView(generics.ListAPIView):
    """Bounded option lists, returned unpaginated and localised."""

    permission_classes = [AllowAny]
    authentication_classes: list = []
    pagination_class = None
    filter_params: dict[str, str] = {}

    def get_queryset(self):
        qs = self.queryset.filter(is_active=True)
        for param, field in self.filter_params.items():
            value = self.request.query_params.get(param)
            if value == "none":
                qs = qs.filter(**{f"{field}__isnull": True})
            elif value:
                qs = qs.filter(**{field: value})
        return qs


class CountryList(ReferenceListView):
    queryset = models.Country.objects.all()
    serializer_class = serializers.CountrySerializer


class LocationList(ReferenceListView):
    queryset = models.Location.objects.all()
    serializer_class = serializers.LocationSerializer
    filter_params = {"country": "country__iso2", "parent": "parent_id", "type": "type"}

    def get_queryset(self):
        if not self.request.query_params.get("country"):
            raise AppError(_("Choose a country."), code="validation_error")
        return super().get_queryset()


class LanguageList(ReferenceListView):
    queryset = models.Language.objects.all()
    serializer_class = serializers.LanguageSerializer


class ReligionList(ReferenceListView):
    queryset = models.Religion.objects.all()
    serializer_class = serializers.ReligionSerializer


class CommunityList(ReferenceListView):
    queryset = models.Community.objects.all()
    serializer_class = serializers.CommunitySerializer
    filter_params = {"religion": "religion_id"}


class SubCommunityList(ReferenceListView):
    queryset = models.SubCommunity.objects.all()
    serializer_class = serializers.SubCommunitySerializer
    filter_params = {"community": "community_id"}


class NakshatraList(ReferenceListView):
    queryset = models.Nakshatra.objects.all()
    serializer_class = serializers.NakshatraSerializer


class RashiList(ReferenceListView):
    queryset = models.Rashi.objects.all()
    serializer_class = serializers.RashiSerializer


class CMSPageView(APIView):
    permission_classes = [AllowAny]
    authentication_classes: list = []

    @extend_schema(responses=serializers.CMSPagePublicSerializer)
    def get(self, request, slug: str):
        language = (get_language() or "en")[:2]
        published = models.CMSPage.objects.filter(slug=slug, status=models.CMSPage.Status.PUBLISHED)
        page = (
            published.filter(locale=language).order_by("-version").first()
            or published.filter(locale="en").order_by("-version").first()
        )
        if page is None:
            raise AppError(_("Page not found."), code="not_found", status_code=404)
        return ok(serializers.CMSPagePublicSerializer(page).data)


class TranslationNamespaceView(APIView):
    permission_classes = [AllowAny]
    authentication_classes: list = []

    def get(self, request, namespace: str):
        language = get_language() or "en"
        rows = models.TranslationString.objects.filter(namespace=namespace)
        return ok({row.key: row.value_for(language) for row in rows})
