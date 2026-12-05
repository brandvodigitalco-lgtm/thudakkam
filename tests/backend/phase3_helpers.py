"""Synthetic builders for Phase 3 tests (candidates, guardians, links). No real personal data."""

import io
import re
from datetime import date

from django.utils import timezone
from PIL import Image

from candidates import services as profiles
from candidates.models import CandidateProfile
from core.models import Country
from guardians import services as gs
from notifications.providers import ConsoleSMSProvider

from .conftest import make_user


def india() -> Country:
    country, _ = Country.objects.get_or_create(iso2="IN", defaults={"name_en": "India", "name_ml": "ഇന്ത്യ"})
    return country


def make_candidate(
    *,
    gender="woman",
    seeking=("man",),
    dob=date(1996, 5, 17),
    approved=True,
    name="Asha Test",
    extra_roles=(),
    **fields,
):
    user = make_user("candidate", *extra_roles)
    user.full_name = name
    user.save(update_fields=["full_name"])
    profile = profiles.get_or_create_profile(user)
    values = {
        "display_name": name.split()[0],
        "gender": gender,
        "date_of_birth": dob,
        "marital_status": "never_married",
        "current_country": india(),
        "city": "Kochi",
        **fields,
    }
    for key, value in values.items():
        setattr(profile, key, value)
    if approved:
        profile.status = CandidateProfile.Status.APPROVED
        profile.approved_at = timezone.now()
    profile.save()
    profile = CandidateProfile.objects.get(pk=profile.pk)  # fresh relation caches
    prefs = profile.preferences
    prefs.seeking_genders = list(seeking)
    prefs.save()
    return user, profile


def make_guardian(name="Ravi Guardian"):
    user = make_user("guardian")
    user.full_name = name
    user.save(update_fields=["full_name"])
    return user


def invite_token(phone: str) -> str:
    for msg in reversed(ConsoleSMSProvider.outbox):
        found = re.search(r"token=([A-Za-z0-9_\-]+)", msg["message"]) if msg["to"] == phone else None
        if found:  # skip later OTP messages to the same number
            return found.group(1)
    raise AssertionError(f"No invitation sent to {phone}")


def link(guardian, candidate_user, scopes=None, relationship_type="father"):
    """Full real flow: guardian invites by phone, candidate accepts, candidate grants scopes."""
    inv = gs.create_invitation(
        guardian, channel="phone", contact=candidate_user.phone, relationship_type=relationship_type
    )
    rel = gs.accept_invitation(candidate_user, gs.resolve_invitation(candidate_user, invitation_id=inv.pk))
    if scopes:
        grants = scopes if isinstance(scopes, dict) else {s: [] for s in scopes}
        gs.set_permissions(candidate_user, rel, grants)
    rel.refresh_from_db()
    return rel


def png_bytes(size=(64, 64), color=(30, 60, 160)) -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", size, color).save(buf, format="PNG")
    return buf.getvalue()


ALL_SCOPES = [
    "view_profile",
    "edit_profile",
    "manage_photos",
    "manage_preferences",
    "search_matches",
    "manage_shortlist",
    "suggest_matches",
    "send_interest",
    "view_interest_status",
    "coordinate_family",
]
