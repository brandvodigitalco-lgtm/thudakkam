from django.conf import settings
from django.contrib import admin
from django.urls import include, path
from drf_spectacular.views import SpectacularAPIView, SpectacularSwaggerView
from rest_framework.permissions import AllowAny

from authentication.permissions import IsPrivilegedWithMFA
from core.views import healthz, readyz

docs_permissions = [AllowAny] if settings.API_DOCS_PUBLIC else [IsPrivilegedWithMFA]

api_v1 = [
    path("", include("core.urls")),
    path("", include("authentication.urls")),
    path("", include("notifications.urls")),
    path("", include("candidates.urls")),
    path("", include("verification.urls")),
    path("", include("moderation.urls")),
    path("", include("support.urls")),
    path("", include("messaging.urls")),
    path("guardians/", include("guardians.urls")),
    path("brokers/", include("brokers.urls")),
    path("payments/", include("payments.urls")),
    path("billing/", include("subscriptions.urls")),
    path("admin/", include("core.admin_urls")),
    path("schema/", SpectacularAPIView.as_view(permission_classes=docs_permissions), name="schema"),
    path(
        "docs/",
        SpectacularSwaggerView.as_view(url_name="schema", permission_classes=docs_permissions),
        name="docs",
    ),
]

urlpatterns = [
    path("healthz", healthz, name="healthz"),
    path("readyz", readyz, name="readyz"),
    path("api/v1/", include(api_v1)),
]

if settings.ENABLE_DJANGO_ADMIN:
    urlpatterns.append(path("django-admin/", admin.site.urls))
