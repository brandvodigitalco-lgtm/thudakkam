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

The database pre-filter (`_mutual_prefilter`) applies every hard filter it can express in SQL in
both directions, so a search no longer loads every approved profile into memory (Phase 8); it
only ever narrows. The exact rule is still `satisfies()` below, applied to every row returned.
Any guardian searching on a candidate's behalf goes through this same function with the
candidate as viewer, so a guardian can never widen what the candidate could see.
"""

from django.db.models import Exists, OuterRef, Q
from django.utils import timezone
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
    if viewer.status == CandidateProfile.Status.PAUSED:
        raise DiscoveryUnavailable(
            _("Your profile is paused. Resume it to search and send interests."), code="profile_paused"
        )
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


def _years_ago(years: int, today):
    try:
        return today.replace(year=today.year - years)
    except ValueError:  # 29 February
        return today.replace(year=today.year - years, day=28)


def _viewer_filters_q(prefs: PartnerPreferences) -> Q:
    """The viewer's own hard filters (see `satisfies`) as SQL on the subject profile."""
    today = timezone.localdate()
    q = Q()
    if prefs.age_min:
        q &= Q(date_of_birth__lte=_years_ago(prefs.age_min, today))
    if prefs.age_max:
        q &= Q(date_of_birth__gt=_years_ago(prefs.age_max + 1, today))
    if prefs.marital_statuses:
        q &= Q(marital_status__in=prefs.marital_statuses)
    countries = _ids(prefs, "countries")
    if countries:
        q &= Q(current_country_id__in=countries)
    must = set(prefs.must_have or [])
    include = {**INCLUDE_UNSPECIFIED_DEFAULTS, **(prefs.include_unspecified or {})}
    if "height" in must and (prefs.height_min_cm or prefs.height_max_cm):
        rng = Q()
        if prefs.height_min_cm:
            rng &= Q(height_cm__gte=prefs.height_min_cm)
        if prefs.height_max_cm:
            rng &= Q(height_cm__lte=prefs.height_max_cm)
        q &= (rng | Q(height_cm__isnull=True)) if include["height"] else rng
    for key, attr in CULTURAL:
        wanted = _ids(prefs, key) if key in must else set()
        if wanted:
            hit = Q(**{f"{attr}__in": wanted})
            q &= (hit | Q(**{f"{attr}__isnull": True})) if include[key] else hit
    return q


def _their_filters_q(viewer: CandidateProfile) -> Q:
    """The other member's age, marital-status and country filters checked against the viewer, as
    SQL. Their height and cultural filters stay with `satisfies` (they depend on `must_have`)."""
    age = age_on(viewer.date_of_birth)
    if age is None:
        q = Q(preferences__age_min__isnull=True, preferences__age_max__isnull=True)
    else:
        q = (Q(preferences__age_min__isnull=True) | Q(preferences__age_min__lte=age)) & (
            Q(preferences__age_max__isnull=True) | Q(preferences__age_max__gte=age)
        )
    q &= Q(preferences__marital_statuses=[]) | Q(
        preferences__marital_statuses__contains=[viewer.marital_status]
    )
    through = PartnerPreferences.countries.through
    any_country = through.objects.filter(partnerpreferences_id=OuterRef("preferences__pk"))
    q &= ~Exists(any_country) | Exists(any_country.filter(country_id=viewer.current_country_id))
    return q


def _mutual_prefilter(viewer: CandidateProfile, prefs: PartnerPreferences) -> Q:
    return _viewer_filters_q(prefs) & _their_filters_q(viewer)


def _hidden_owner_ids():
    from moderation.services import hidden_owner_ids

    return hidden_owner_ids()


def eligible_profiles_for(viewer: CandidateProfile, extra: Q | None = None) -> list[CandidateProfile]:
    prefs = ensure_can_discover(viewer)
    qs = _base_queryset(viewer, prefs).filter(_mutual_prefilter(viewer, prefs))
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
