"""Mutual eligibility (D-10, DATABASE_SCHEMA §8).

Profile B is eligible for viewer A iff hard(A.preferences) ⊨ B **and** hard(B.preferences) ⊨ A.
* `seeking_genders` must be set on both sides; eligibility never derives from gender alone.
* Age, marital status and countries are hard filters whenever set.
* Height and cultural filters (religion, community, sub-community, mother tongue, nakshatra,
  rashi) are hard only
  when listed in `must_have`.
* A blank field on B satisfies a hard filter only if A's `include_unspecified` allows it;
  the default is True for religion/community/sub-community/nakshatra/rashi (D-3) and False
  otherwise.
* Admin ranking settings never change this result.

The database pre-filter narrows candidates cheaply; the exact rule is `satisfies()` below.
Any guardian searching on a candidate's behalf goes through this same function with the
candidate as viewer, so a guardian can never widen what the candidate could see.
"""

from django.db.models import Q
from django.utils.translation import gettext_lazy as _

from candidates.models import CandidateProfile, PartnerPreferences
from candidates.services import age_on
from core.exceptions import AppError

INCLUDE_UNSPECIFIED_DEFAULTS = {
    "height": False,
    "religions": True,
    "communities": True,
    "sub_communities": True,
    "mother_tongues": False,
    "nakshatras": True,
    "rashis": True,
}
CULTURAL = (
    ("religions", "religion_id"),
    ("communities", "community_id"),
    ("sub_communities", "sub_community_id"),
    ("mother_tongues", "mother_tongue_id"),
    ("nakshatras", "nakshatra_id"),
    ("rashis", "rashi_id"),
)


class DiscoveryUnavailable(AppError):
    status_code = 409
    default_code = "discovery_unavailable"


def _ids(prefs: PartnerPreferences, name: str) -> set:
    cache = getattr(prefs, "_id_cache", None)
    if cache is None:
        cache = prefs._id_cache = {}
    if name not in cache:
        cache[name] = {obj.pk for obj in getattr(prefs, name).all()}
    return cache[name]


def satisfies(prefs: PartnerPreferences | None, subject: CandidateProfile) -> bool:
    """Does `subject` satisfy the hard filters of `prefs`?"""
    if prefs is None or not prefs.seeking_genders or subject.gender not in prefs.seeking_genders:
        return False
    age = age_on(subject.date_of_birth)
    if prefs.age_min and (age is None or age < prefs.age_min):
        return False
    if prefs.age_max and (age is None or age > prefs.age_max):
        return False
    if prefs.marital_statuses and subject.marital_status not in prefs.marital_statuses:
        return False
    countries = _ids(prefs, "countries")
    if countries and subject.current_country_id not in countries:
        return False
    must = set(prefs.must_have or [])
    include = {**INCLUDE_UNSPECIFIED_DEFAULTS, **(prefs.include_unspecified or {})}
    if "height" in must and (prefs.height_min_cm or prefs.height_max_cm):
        if subject.height_cm is None:
            if not include["height"]:
                return False
        elif (prefs.height_min_cm and subject.height_cm < prefs.height_min_cm) or (
            prefs.height_max_cm and subject.height_cm > prefs.height_max_cm
        ):
            return False
    for key, attr in CULTURAL:
        if key not in must:
            continue
        wanted = _ids(prefs, key)
        if not wanted:
            continue
        value = getattr(subject, attr)
        if value is None:
            if not include[key]:
                return False
        elif value not in wanted:
            return False
    return True


def _prefetched(qs):
    return qs.select_related(
        "preferences",
        "privacy",
        "owner_user",
        "mother_tongue",
        "religion",
        "community",
        "current_country",
        "nakshatra",
        "sub_community",
        "rashi",
    ).prefetch_related(
        "preferences__countries",
        "preferences__religions",
        "preferences__communities",
        "preferences__sub_communities",
        "preferences__mother_tongues",
        "preferences__nakshatras",
        "preferences__rashis",
    )


def blocked_ids(profile: CandidateProfile) -> set:
    from matchmaking.models import BlockedProfile

    rows = BlockedProfile.objects.filter(Q(blocker=profile) | Q(blocked=profile)).values_list(
        "blocker_id", "blocked_id"
    )
    return {pk for pair in rows for pk in pair} - {profile.pk}


def ensure_can_discover(viewer: CandidateProfile) -> PartnerPreferences:
    from core import features

    features.require("discovery")
    if viewer.status != CandidateProfile.Status.APPROVED:
        raise DiscoveryUnavailable(
            _("Discovery opens once the profile is approved."), code="profile_not_approved"
        )
    prefs = PartnerPreferences.objects.filter(profile=viewer).first()
    if prefs is None or not prefs.seeking_genders:
        raise DiscoveryUnavailable(
            _("Choose whom you are looking for in partner preferences first."), code="seeking_not_set"
        )
    return prefs


def _base_queryset(viewer: CandidateProfile, prefs: PartnerPreferences):
    return (
        CandidateProfile.objects.filter(
            status=CandidateProfile.Status.APPROVED,
            owner_user__status="active",
            privacy__profile_visibility="members",
            gender__in=prefs.seeking_genders,
            preferences__seeking_genders__contains=[viewer.gender],
        )
        .exclude(pk=viewer.pk)
        .exclude(pk__in=blocked_ids(viewer))
        .exclude(owner_user_id__in=_hidden_owner_ids())
    )


def _hidden_owner_ids():
    from moderation.services import hidden_owner_ids

    return hidden_owner_ids()


def eligible_profiles_for(viewer: CandidateProfile, extra: Q | None = None) -> list[CandidateProfile]:
    prefs = ensure_can_discover(viewer)
    qs = _base_queryset(viewer, prefs)
    if extra is not None:
        qs = qs.filter(extra)
    qs = _prefetched(qs).order_by("-approved_at", "pk")
    return [p for p in qs if satisfies(prefs, p) and satisfies(getattr(p, "preferences", None), viewer)]


def is_eligible(viewer: CandidateProfile, target: CandidateProfile) -> bool:
    try:
        prefs = ensure_can_discover(viewer)
    except DiscoveryUnavailable:
        return False
    target = _prefetched(_base_queryset(viewer, prefs).filter(pk=target.pk)).first()
    return (
        target is not None
        and satisfies(prefs, target)
        and satisfies(getattr(target, "preferences", None), viewer)
    )
