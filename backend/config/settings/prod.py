"""Production settings. Refuses to start with unsafe configuration."""

from django.core.exceptions import ImproperlyConfigured

from .base import *  # noqa: F403
from .base import ALLOWED_HOSTS, DEBUG, SECRET_KEY, SMS_PROVIDER, env, env_bool

if DEBUG:
    raise ImproperlyConfigured("DJANGO_DEBUG must be false outside development")
if len(SECRET_KEY) < 50 or SECRET_KEY.startswith(("change-me", "test-", "dev-")):
    raise ImproperlyConfigured("DJANGO_SECRET_KEY is missing or weak")
if not ALLOWED_HOSTS or "*" in ALLOWED_HOSTS:
    raise ImproperlyConfigured("DJANGO_ALLOWED_HOSTS must list explicit hosts")
if SMS_PROVIDER == "console":
    raise ImproperlyConfigured("The console SMS provider is for development only")
if env("PAYMENT_PROVIDER", "") == "sandbox" or env_bool("PAYMENTS_ALLOW_SANDBOX", False):
    raise ImproperlyConfigured("The sandbox payment provider is for development and tests only")

SECURE_SSL_REDIRECT = env_bool("SECURE_SSL_REDIRECT", True)
SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")
SECURE_HSTS_SECONDS = 31536000
SECURE_HSTS_INCLUDE_SUBDOMAINS = True
SECURE_HSTS_PRELOAD = True
SESSION_COOKIE_SECURE = True
CSRF_COOKIE_SECURE = True
API_DOCS_PUBLIC = env_bool("API_DOCS_PUBLIC", False)
ENABLE_DJANGO_ADMIN = env_bool("ENABLE_DJANGO_ADMIN", False)

# Private S3 storage (buckets are created by infrastructure/aws).
STORAGES = {
    "default": {
        "BACKEND": "storages.backends.s3.S3Storage",
        "OPTIONS": {
            "bucket_name": env("AWS_PROFILE_MEDIA_BUCKET", required=True),
            "default_acl": None,
            "querystring_auth": True,
            "querystring_expire": 300,
            "file_overwrite": False,
        },
    },
    "staticfiles": {"BACKEND": "django.contrib.staticfiles.storage.StaticFilesStorage"},
    # Separate private bucket with its own KMS key (CLOUD_INFRASTRUCTURE §8). Files are streamed
    # through the API to the assigned reviewer only, so no pre-signed URLs are issued.
    "identity_documents": {
        "BACKEND": "storages.backends.s3.S3Storage",
        "OPTIONS": {
            "bucket_name": env("AWS_IDENTITY_DOCS_BUCKET", required=True),
            "default_acl": None,
            "querystring_auth": True,
            "querystring_expire": 60,
            "file_overwrite": False,
        },
    },
}
AWS_S3_REGION_NAME = env("AWS_REGION", "ap-south-1")
