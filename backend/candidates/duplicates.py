"""Possible duplicate profiles for reviewers (PRD §6 "Candidate moderation: ... duplicate
detection"; §17 fake profiles / impersonation).

A hint, never a decision: the reviewer sees other profiles with the same date of birth and gender
whose account name or display name matches after normalisation (case, spacing and punctuation
ignored). It returns profile codes and statuses only, never contact details. Phone numbers and
emails are already unique per account (D-15), so those cannot repeat. Photo similarity is not
checked: it would need an image-matching service (not chosen).
"""

import re
import unicodedata

from candidates.models import CandidateProfile

_PUNCT = re.compile(r"[\W_]+", re.UNICODE)


def normalise(name: str | None) -> str:
    text = unicodedata.normalize("NFKC", name or "").casefold()
    return " ".join(_PUNCT.sub(" ", text).split())


def possible_duplicates(profile: CandidateProfile, limit: int = 10) -> list[dict]:
    if profile.date_of_birth is None:
        return []
    owner_name = normalise(profile.owner_user.full_name if profile.owner_user_id else "")
    display = normalise(profile.display_name)
    qs = (
        CandidateProfile.objects.filter(date_of_birth=profile.date_of_birth)
        .exclude(pk=profile.pk)
        .select_related("owner_user")
        .order_by("created_at")
    )
    if profile.owner_user_id:
        qs = qs.exclude(owner_user_id=profile.owner_user_id)
    if profile.gender:
        qs = qs.filter(gender=profile.gender)
    rows = []
    for other in qs[:200]:
        matched = []
        if owner_name and other.owner_user_id and normalise(other.owner_user.full_name) == owner_name:
            matched.append("full_name")
        if display and normalise(other.display_name) == display:
            matched.append("display_name")
        if not matched:
            continue
        if profile.city and normalise(other.city) == normalise(profile.city):
            matched.append("city")
        rows.append(
            {
                "profile_id": str(other.pk),
                "profile_code": other.profile_code,
                "status": other.status,
                "account_status": other.owner_user.status if other.owner_user_id else None,
                "matched_on": ["date_of_birth", *(["gender"] if profile.gender else []), *matched],
            }
        )
        if len(rows) >= limit:
            break
    return rows
