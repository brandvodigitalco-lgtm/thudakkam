"""Field encryption with the platform key (FIELD_ENCRYPTION_KEY, Fernet: AES-128-CBC + HMAC).
Used for message text (Phase 7); identity documents use the same key (verification.services)."""

from cryptography.fernet import Fernet
from django.conf import settings


def fernet() -> Fernet:
    return Fernet(settings.FIELD_ENCRYPTION_KEY.encode())


def encrypt_text(text: str) -> str:
    return fernet().encrypt(text.encode("utf-8")).decode("ascii")


def decrypt_text(token: str) -> str:
    return fernet().decrypt(token.encode("ascii")).decode("utf-8")
