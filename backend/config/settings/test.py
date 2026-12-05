"""Test settings: fast hashing, in-memory cache/channels, eager Celery, console providers."""

import os
import tempfile
from pathlib import Path

os.environ.setdefault("DJANGO_SECRET_KEY", "test-secret-key-not-for-production-use-0000000000")
os.environ.setdefault("OTP_HMAC_KEY", "test-otp-hmac-key")
os.environ.setdefault("JWT_SIGNING_KEY", "test-jwt-signing-key-with-enough-length-000000")
os.environ.setdefault("FIELD_ENCRYPTION_KEY", "0x5lW0gfz1d6s2BOtOTcqAqy5X2Vd0ZUDY3K4Ubo7oI=")
os.environ["ENVIRONMENT"] = "test"  # never inherit development behaviour (e.g. dev_code)
os.environ.pop("REDIS_URL", None)

from .base import *  # noqa: E402,F403

PASSWORD_HASHERS = ["django.contrib.auth.hashers.MD5PasswordHasher"]
CACHES = {"default": {"BACKEND": "django.core.cache.backends.locmem.LocMemCache"}}
CHANNEL_LAYERS = {"default": {"BACKEND": "channels.layers.InMemoryChannelLayer"}}
CELERY_TASK_ALWAYS_EAGER = True
CELERY_BROKER_URL = "memory://"
EMAIL_BACKEND = "django.core.mail.backends.locmem.EmailBackend"
SMS_PROVIDER = "console"
API_DOCS_PUBLIC = True
REST_FRAMEWORK = {**REST_FRAMEWORK}  # noqa: F405
REST_FRAMEWORK["DEFAULT_THROTTLE_RATES"] = {"anon": "1000/min", "user": "1000/min", "auth": "1000/min"}
LOGGING = {"version": 1, "disable_existing_loggers": False, "root": {"level": "WARNING"}}
# Uploaded test photos go to a throwaway directory, never the repository.
MEDIA_ROOT = Path(tempfile.gettempdir()) / "thudakkam-test-media"
STORAGES = {  # noqa: F405
    **STORAGES,  # noqa: F405
    "identity_documents": {
        "BACKEND": "django.core.files.storage.FileSystemStorage",
        "OPTIONS": {"location": Path(tempfile.gettempdir()) / "thudakkam-test-identity"},
    },
}
# Signed payment simulator for tests (never production; refused by settings/prod.py).
PAYMENT_PROVIDER = "sandbox"
PAYMENTS_ALLOW_SANDBOX = True
PAYMENT_SANDBOX_SECRET = "test-sandbox-webhook-secret"  # noqa: S105 - test-only value
