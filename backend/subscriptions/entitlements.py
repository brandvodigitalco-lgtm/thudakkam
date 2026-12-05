"""Central entitlement service (Phase 6).

One registry says which plan fields are features, which audience they belong to, and how their
usage is counted. Every backend check — API views, services and background jobs — goes through
`check_limit` / `require_feature` here, and the subscription pages read `summary` from here, so
the UI, the API and the jobs always agree.

Rules:
* Entitlements come only from the server: the effective plan is computed from subscriptions
  that were activated by a verified payment event or an audited admin grant (see
  subscriptions.services). Nothing a client sends can change them.
* A NULL limit means "no limit"; it must be set deliberately by an admin.
* Entitlements never widen privacy: a paid plan only changes counts and search filters. Access
  to a candidate's private data, contact details or conversations is governed by the
  candidate's consent (brokers.services, guardians.services, matchmaking.visibility), never by
  a plan.
"""

from dataclasses import dataclass
from datetime import timedelta

from django.utils import timezone
from django.utils.translation import gettext_lazy as _

from core import platform_settings as ps
from core.exceptions import Forbidden
from subscriptions.models import Plan

BROKER = Plan.Audience.BROKER
INDIVIDUAL = Plan.Audience.INDIVIDUAL


@dataclass(frozen=True)
class Feature:
    code: str
    audience: str
    kind: str  # "limit" (a count per window) or "flag" (on/off)
    window: str = ""  # "day", "month" or "total" for limits


FEATURES: dict[str, Feature] = {
    f.code: f
    for f in (
        Feature("max_clients", BROKER, "limit", "total"),
        Feature("daily_profile_views", BROKER, "limit", "day"),
        Feature("monthly_suggestions", BROKER, "limit", "month"),
        Feature("daily_interests", INDIVIDUAL, "limit", "day"),
        Feature("max_shortlist", INDIVIDUAL, "limit", "total"),
        Feature("advanced_search", INDIVIDUAL, "flag"),
    )
}

# Search filters that need the `advanced_search` feature.
ADVANCED_SEARCH_FILTERS = ("community", "sub_community", "nakshatra", "rashi")


def features_for(audience: str) -> list[Feature]:
    return [f for f in FEATURES.values() if f.audience == audience]


# ------------------------------------------------------------------ checks


def check_limit(plan: Plan, code: str, used: int, *, adding: int = 1) -> None:
    feature = FEATURES[code]  # KeyError on an unknown feature: a programming error
    if feature.kind != "limit" or plan.audience != feature.audience:
        raise ValueError(f"{code} is not a limit of {plan.audience} plans")
    limit = getattr(plan, code)
    if limit is not None and used + adding > limit:
        raise Forbidden(
            _("Your plan limit has been reached. Upgrade your plan or free up capacity."),
            code="plan_limit_reached",
            details={"limit": code, "allowed": limit, "used": used},
        )


def require_feature(plan: Plan | None, code: str) -> None:
    feature = FEATURES[code]
    if feature.kind != "flag":
        raise ValueError(f"{code} is not a feature flag")
    if plan is None or not getattr(plan, code):
        raise Forbidden(
            _("This feature is not included in your plan."),
            code="feature_not_in_plan",
            details={"feature": code},
        )


# ------------------------------------------------------------------ usage


def _broker_usage(user) -> dict[str, int]:
    from brokers import services as bs

    u = bs.usage(user)
    return {
        "max_clients": u["active_clients"] + u["pending_invitations"],
        "daily_profile_views": u["profile_views_today"],
        "monthly_suggestions": u["suggestions_this_month"],
    }


def _candidate_profile(user):
    from candidates.models import CandidateProfile

    return CandidateProfile.objects.filter(owner_user=user).first()


def interests_sent_last_day(profile) -> int:
    from matchmaking.models import InterestRequest

    since = timezone.now() - timedelta(days=1)
    return InterestRequest.objects.filter(from_profile=profile, sent_at__gte=since).count()


def _individual_usage(user) -> dict[str, int]:
    from matchmaking.models import Shortlist

    profile = _candidate_profile(user)
    if profile is None:
        return {"daily_interests": 0, "max_shortlist": 0}
    return {
        "daily_interests": interests_sent_last_day(profile),
        "max_shortlist": Shortlist.objects.filter(owner_profile=profile).count(),
    }


def usage(user, audience: str) -> dict[str, int]:
    return _broker_usage(user) if audience == BROKER else _individual_usage(user)


def summary(user, audience: str, plan: Plan | None) -> list[dict]:
    """What the plan gives and how much is used — the same numbers the checks use."""
    used = usage(user, audience) if plan is not None else {}
    rows = []
    for f in features_for(audience):
        if f.kind == "flag":
            rows.append({"code": f.code, "kind": "flag", "included": bool(plan and getattr(plan, f.code))})
        else:
            rows.append(
                {
                    "code": f.code,
                    "kind": "limit",
                    "window": f.window,
                    "limit": getattr(plan, f.code) if plan else 0,
                    "used": used.get(f.code, 0),
                }
            )
    return rows


# ------------------------------------------------------------------ candidate helpers


def plan_for_profile(profile) -> Plan | None:
    """The individual plan that governs a candidate profile — the candidate's own plan, also
    when a guardian acts for them."""
    from subscriptions import services as subs

    if profile.owner_user_id is None:
        return subs.free_plan(INDIVIDUAL)
    plan, _sub = subs.effective_plan(profile.owner_user, INDIVIDUAL)
    return plan


def daily_interest_limit(profile) -> int | None:
    plan = plan_for_profile(profile)
    if plan is None:
        # No individual plan configured at all: fall back to the Phase 2 platform setting.
        return ps.get("interests.daily_limit")
    return plan.daily_interests


def check_shortlist_capacity(profile) -> None:
    from matchmaking.models import Shortlist

    plan = plan_for_profile(profile)
    if plan is not None:
        check_limit(plan, "max_shortlist", Shortlist.objects.filter(owner_profile=profile).count())


def check_search_filters(profile, params: dict) -> None:
    if any(params.get(key) for key in ADVANCED_SEARCH_FILTERS):
        plan = plan_for_profile(profile)
        if plan is not None:  # no plans configured: Phase 2 behaviour (all filters available)
            require_feature(plan, "advanced_search")
