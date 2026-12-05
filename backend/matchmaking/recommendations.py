"""Recommended profiles (PRD §12; D-10).

Sequence (PRD §12): candidate preferences → visibility and safety filter → hard-constraint filter
→ ranking → match reasons. Steps 1–3 are exactly `eligible_profiles_for` (mutual eligibility,
privacy, blocks, moderation), so ranking can never include a profile that search would exclude.
Admins configure only the ranking (D-10): weights, minimum completeness, freshness and the daily
count, all platform settings.

Ranking signals, each scored 0..1 and weighted:
* preferences — share of the viewer's *own* soft preferences the profile matches (compatibility
  explanation; hidden fields count as unknown, never as a match);
* completeness — the profile's completeness percentage;
* verified — an approved identity verification;
* activity — the owner signed in within `recommendations.freshness_days`;
* photo — an approved main photo.

Excluded: profiles below the minimum completeness, and profiles the viewer already has any
interest with (either direction, any status), is connected to, or has shortlisted. Results carry
reasons, never a numeric score, so the interface does not imply certainty (PRD §12). Sensitive
attributes (religion, community) affect ranking only through the viewer's own preferences.
"""

from datetime import timedelta

from django.db.models import Q
from django.utils import timezone

from candidates.models import CandidateProfile
from core import platform_settings as ps
from matchmaking.compatibility import explain
from matchmaking.eligibility import eligible_profiles_for, ensure_can_discover
from matchmaking.models import InterestRequest, MatchConnection, Shortlist

SIGNALS = ("preferences", "completeness", "verified", "activity", "photo")
REASON_FOR = {
    "preferences": "matches_your_preferences",
    "verified": "identity_verified",
    "activity": "recently_active",
    "completeness": "complete_profile",
    "photo": "has_photo",
}


def _excluded_ids(viewer: CandidateProfile) -> set:
    ids = set()
    for a, b in InterestRequest.objects.filter(Q(from_profile=viewer) | Q(to_profile=viewer)).values_list(
        "from_profile_id", "to_profile_id"
    ):
        ids.update((a, b))
    for a, b in MatchConnection.objects.filter(Q(profile_a=viewer) | Q(profile_b=viewer)).values_list(
        "profile_a_id", "profile_b_id"
    ):
        ids.update((a, b))
    ids.update(Shortlist.objects.filter(owner_profile=viewer).values_list("profile_id", flat=True))
    ids.discard(viewer.pk)
    return ids


def _verified_owner_ids(owner_ids) -> set:
    from verification.models import VerificationCase

    return set(
        VerificationCase.objects.filter(
            user_id__in=owner_ids, status=VerificationCase.Status.APPROVED
        ).values_list("user_id", flat=True)
    )


def _photo_profile_ids(profile_ids) -> set:
    from candidates.models import ProfilePhoto

    return set(
        ProfilePhoto.objects.filter(
            profile_id__in=profile_ids, moderation_status="approved", is_primary=True
        ).values_list("profile_id", flat=True)
    )


def recommend(viewer: CandidateProfile, cards_for) -> list[dict]:
    """`cards_for(profiles)` renders member cards for the viewer (the same cards search shows)."""
    prefs = ensure_can_discover(viewer)
    min_complete = ps.get("recommendations.min_completeness")
    excluded = _excluded_ids(viewer)
    pool = [
        p
        for p in eligible_profiles_for(viewer, Q(completeness_pct__gte=min_complete))
        if p.pk not in excluded
    ]
    if not pool:
        return []
    weights = {s: ps.get(f"recommendations.weight_{s}") for s in SIGNALS}
    fresh_after = timezone.now() - timedelta(days=ps.get("recommendations.freshness_days"))
    verified = _verified_owner_ids([p.owner_user_id for p in pool])
    photos = _photo_profile_ids([p.pk for p in pool])
    cards = {card["id"]: card for card in cards_for(pool)}
    scored = []
    for profile in pool:
        card = cards[str(profile.pk)]
        compat = explain(prefs, card)
        soft = [c for c in compat["criteria"] if not c["hard"] and c["status"] in ("match", "no_match")]
        values = {
            "preferences": (sum(c["status"] == "match" for c in soft) / len(soft)) if soft else 0.5,
            "completeness": (profile.completeness_pct or 0) / 100,
            "verified": 1.0 if profile.owner_user_id in verified else 0.0,
            "activity": 1.0
            if profile.owner_user
            and profile.owner_user.last_login
            and profile.owner_user.last_login >= fresh_after
            else 0.0,
            "photo": 1.0 if profile.pk in photos else 0.0,
        }
        score = sum(weights[s] * values[s] for s in SIGNALS)
        reasons = [
            REASON_FOR[s]
            for s in SIGNALS
            if weights[s] > 0
            and (values[s] >= 0.8 if s in ("preferences", "completeness") else values[s] == 1.0)
            and (s != "preferences" or soft)
        ]
        card["compatibility"] = compat
        card["reasons"] = reasons
        scored.append((score, profile.approved_at or profile.created_at, str(profile.pk), card))
    scored.sort(key=lambda row: (-row[0], -row[1].timestamp(), row[2]))
    return [row[3] for row in scored[: ps.get("recommendations.daily_count")]]
