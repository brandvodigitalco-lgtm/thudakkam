"""Profile photo upload and access.

* Accepts JPEG, PNG or WebP up to `photos.max_size_mb`, at most `photos.max_per_profile`.
* The image is decoded and re-encoded with Pillow, which drops EXIF metadata (GPS location,
  device serial numbers) and rejects files that only pretend to be images.
* Every new photo is `pending` until a moderator approves it; other members never see
  pending or rejected photos. Malware scanning (ClamAV, P2D provisional) is not configured
  yet — see PHASE_3_REPORT "not implemented".
"""

import hashlib
import io
import uuid

from django.core.files.base import ContentFile
from django.db import transaction
from django.utils.translation import gettext_lazy as _
from PIL import Image, UnidentifiedImageError

from candidates.models import CandidateProfile, ProfileChange, ProfilePhoto
from core import platform_settings as ps
from core.audit import audit
from core.exceptions import AppError

FORMATS = {"JPEG": ("jpg", "image/jpeg"), "PNG": ("png", "image/png"), "WEBP": ("webp", "image/webp")}
MAX_PIXELS = 40_000_000


def upload_photo(profile: CandidateProfile, upload, *, actor, actor_role: str, request=None) -> ProfilePhoto:
    max_bytes = ps.get("photos.max_size_mb") * 1024 * 1024
    if upload.size > max_bytes:
        raise AppError(_("The photo is too large."), code="photo_too_large")
    if profile.photos.count() >= ps.get("photos.max_per_profile"):
        raise AppError(_("You have reached the maximum number of photos."), code="photo_limit")
    raw = upload.read()
    try:
        Image.MAX_IMAGE_PIXELS = MAX_PIXELS
        with Image.open(io.BytesIO(raw)) as probe:
            probe.verify()
        image = Image.open(io.BytesIO(raw))
        fmt = image.format
        if fmt not in FORMATS:
            raise AppError(_("Upload a JPEG, PNG or WebP image."), code="photo_type")
        image.load()
    except (UnidentifiedImageError, OSError, Image.DecompressionBombError) as exc:
        raise AppError(_("Upload a JPEG, PNG or WebP image."), code="photo_type") from exc
    ext, content_type = FORMATS[fmt]
    clean = io.BytesIO()
    if fmt == "JPEG" and image.mode not in ("RGB", "L"):
        image = image.convert("RGB")
    image.save(clean, format=fmt)  # re-encode without EXIF / metadata
    data = clean.getvalue()
    with transaction.atomic():
        photo = ProfilePhoto(
            id=uuid.uuid4(),
            profile=profile,
            extension=ext,
            content_type=content_type,
            size_bytes=len(data),
            width=image.width,
            height=image.height,
            sha256=hashlib.sha256(data).hexdigest(),
            is_primary=not profile.photos.filter(is_primary=True).exists(),
            uploaded_by=actor,
        )
        photo.image.save(f"{photo.id}.{ext}", ContentFile(data), save=False)
        photo.save()
        ProfileChange.objects.create(
            profile=profile,
            changed_by=actor,
            actor_role=actor_role,
            area="photos",
            field="photo_added",
            new_value=str(photo.pk),
        )
        audit("photo.uploaded", actor=actor, actor_role=actor_role, target=photo, request=request)
    return photo


def delete_photo(photo: ProfilePhoto, *, actor, actor_role: str, request=None) -> None:
    profile = photo.profile
    with transaction.atomic():
        was_primary = photo.is_primary
        ProfileChange.objects.create(
            profile=profile,
            changed_by=actor,
            actor_role=actor_role,
            area="photos",
            field="photo_removed",
            old_value=str(photo.pk),
        )
        audit("photo.deleted", actor=actor, actor_role=actor_role, target=photo, request=request)
        storage, name = photo.image.storage, photo.image.name
        photo.delete()
        transaction.on_commit(lambda: storage.delete(name))
        if was_primary:
            nxt = profile.photos.order_by("created_at").first()
            if nxt:
                nxt.is_primary = True
                nxt.save(update_fields=["is_primary", "updated_at"])


def set_primary(photo: ProfilePhoto, *, actor, actor_role: str) -> None:
    with transaction.atomic():
        photo.profile.photos.filter(is_primary=True).update(is_primary=False)
        photo.is_primary = True
        photo.save(update_fields=["is_primary", "updated_at"])
        ProfileChange.objects.create(
            profile=photo.profile,
            changed_by=actor,
            actor_role=actor_role,
            area="photos",
            field="primary_photo",
            new_value=str(photo.pk),
        )
