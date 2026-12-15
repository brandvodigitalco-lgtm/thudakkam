"""Production settings. Refuses to start with unsafe configuration."""

from django.core.exceptions import ImproperlyConfigured

from .base import *  # noqa: F403
from .base import (
    ALLOWED_HOSTS,
    DEBUG,
    EMAIL_BACKEND,
    FIELD_ENCRYPTION_KEY,
    OTP_HMAC_KEY,
    REDIS_URL,
    SECRET_KEY,
    SMS_PROVIDER,
    env,
    env_bool,
)

if DEBUG:
    raise ImproperlyConfigured("DJANGO_DEBUG must be false outside development")
if len(SECRET_KEY) < 50 or SECRET_KEY.startswith(("change-me", "test-", "dev-")):
    raise ImproperlyConfigured("DJANGO_SECRET_KEY is missing or weak")
if not ALLOWED_HOSTS or "*" in ALLOWED_HOSTS:
    raise ImproperlyConfigured("DJANGO_ALLOWED_HOSTS must list explicit hosts")
if SMS_PROVIDER == "console":
    raise ImproperlyConfigured("The console SMS provider is for development only")
# Phase 8: these backends print or keep mail (and so OTP codes) in the process or on local disk.
if (
    not EMAIL_BACKEND
    or EMAIL_BACKEND.rsplit(".", 2)[0] == "django.core.mail.backends"
    and (EMAIL_BACKEND.rsplit(".", 2)[1] in {"console", "locmem", "filebased", "dummy"})
):
    raise ImproperlyConfigured("EMAIL_BACKEND must deliver real email outside development")
if len(OTP_HMAC_KEY) < 32 or OTP_HMAC_KEY.startswith(("change-me", "test-", "dev-")):
    raise ImproperlyConfigured("OTP_HMAC_KEY is missing or weak")
try:
    from cryptography.fernet import Fernet

    Fernet(FIELD_ENCRYPTION_KEY)
except Exception as exc:  # noqa: BLE001
    raise ImproperlyConfigured("FIELD_ENCRYPTION_KEY must be a valid Fernet key") from exc
# Rate limits, lockouts, throttles, the WebSocket layer and Celery all need one shared Redis; a
# per-process memory cache would let each instance count separately.
if not REDIS_URL:
    raise ImproperlyConfigured("REDIS_URL is required outside development")
if env("PAYMENT_PROVIDER", "") == "sandbox" or env_bool("PAYMENTS_ALLOW_SANDBOX", False):
    raise ImproperlyConfigured("The sandbox payment provider is for development and tests only")

# A connection pool per process (see base.py, DB_POOL_MAX_SIZE): size it so that
# processes x DB_POOL_MAX_SIZE stays below the database's max_connections.
if not DATABASES["default"].get("OPTIONS", {}).get("pool"):  # noqa: F405
    _pool_max = int(env("DB_POOL_MAX_SIZE", "20"))
    if _pool_max < 1:
        raise ImproperlyConfigured("DB_POOL_MAX_SIZE must be at least 1 in production")
    DATABASES["default"]["CONN_MAX_AGE"] = 0  # noqa: F405
    DATABASES["default"].setdefault("OPTIONS", {})["pool"] = {  # noqa: F405
        "min_size": min(int(env("DB_POOL_MIN_SIZE", "2")), _pool_max),
        "max_size": _pool_max,
        "timeout": int(env("DB_POOL_TIMEOUT", "10")),
    }

# S3-compatible storage. Leave AWS_S3_ENDPOINT_URL empty for AWS S3; set it for Supabase Storage's
# S3 endpoint (https://<project-ref>.storage.supabase.co/storage/v1/s3), which needs path-style
# addressing and SigV4. Access keys come from AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY.
AWS_S3_ENDPOINT_URL = env("AWS_S3_ENDPOINT_URL", "").strip() or None
if AWS_S3_ENDPOINT_URL:
    if not AWS_S3_ENDPOINT_URL.startswith("https://"):
        raise ImproperlyConfigured("AWS_S3_ENDPOINT_URL must use https://")
    AWS_S3_ADDRESSING_STYLE = "path"
AWS_S3_SIGNATURE_VERSION = "s3v4"

# Real SMS adapters available in notifications/providers.py. None exists yet: the provider is an
# owner decision (PHASE_8_REPORT, OD-1), so production and staging refuse to start until one is
# implemented and listed here. Kept last so every other check above is reported first.
PRODUCTION_SMS_PROVIDERS: frozenset[str] = frozenset()
if SMS_PROVIDER not in PRODUCTION_SMS_PROVIDERS:
    raise ImproperlyConfigured(f"No SMS adapter is implemented for SMS_PROVIDER={SMS_PROVIDER!r}")

SECURE_SSL_REDIRECT = env_bool("SECURE_SSL_REDIRECT", True)
SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")
SECURE_HSTS_SECONDS = 31536000
SECURE_HSTS_INCLUDE_SUBDOMAINS = True
SECURE_HSTS_PRELOAD = True
SESSION_COOKIE_SECURE = True
CSRF_COOKIE_SECURE = True
API_DOCS_PUBLIC = env_bool("API_DOCS_PUBLIC", False)
ENABLE_DJANGO_ADMIN = env_bool("ENABLE_DJANGO_ADMIN", False)

# Private S3-compatible storage: AWS S3, or Supabase Storage via AWS_S3_ENDPOINT_URL (above).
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
    # Separate private bucket (on AWS, with its own KMS key: CLOUD_INFRASTRUCTURE §8). Files are streamed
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
