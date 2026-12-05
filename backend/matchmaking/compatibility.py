"""Compatibility explanation (PRD §3 Discover: "compatibility explanation").

Explains a profile to the viewer against the **viewer's own** partner preferences only. It never
reads or reveals the other member's preferences, and it works only from the member card the viewer
may already see: when the other member hides their cultural details at the viewer's level, those
criteria are reported as `not_shared`, never as a match or a mismatch.

Statuses: `match`, `no_match`, `not_specified` (the other member left the field blank),
`not_shared` (hidden by the other member's privacy settings). `hard` marks criteria that decide
eligibility (D-10): age, marital status and countries whenever set, other criteria only when
listed in `must_have`. Ranking settings never change this output.
"""

from candidates.models import PartnerPreferences
from matchmaking.eligibility import CULTURAL, _ids

CULTURAL_CARD_KEYS = {
    "religions": "religion",
    "communities": "community",
    "sub_communities": "sub_community",
    "mother_tongues": "mother_tongue",
    "nakshatras": "nakshatra",
    "rashis": "rashi",
}


def _row(key: str, status: str, hard: bool) -> dict:
    return {"key": key, "status": status, "hard": hard}


def explain(prefs: PartnerPreferences | None, card: dict) -> dict:
    criteria: list[dict] = []
    if prefs is not None:
        must = set(prefs.must_have or [])
        age = card.get("age")
        if prefs.age_min or prefs.age_max:
            if age is None:
                status = "not_specified"
            else:
                ok = (not prefs.age_min or age >= prefs.age_min) and (
                    not prefs.age_max or age <= prefs.age_max
                )
                status = "match" if ok else "no_match"
            criteria.append(_row("age", status, True))
        if prefs.marital_statuses:
            value = card.get("marital_status")
            status = (
                "not_specified" if not value else ("match" if value in prefs.marital_statuses else "no_match")
            )
            criteria.append(_row("marital_status", status, True))
        countries = {str(pk) for pk in _ids(prefs, "countries")}
        if countries:
            country = card.get("current_country")
            status = (
                "not_specified" if not country else ("match" if country["id"] in countries else "no_match")
            )
            criteria.append(_row("country", status, True))
        if prefs.height_min_cm or prefs.height_max_cm:
            height = card.get("height_cm")
            if height is None:
                status = "not_specified"
            else:
                ok = (not prefs.height_min_cm or height >= prefs.height_min_cm) and (
                    not prefs.height_max_cm or height <= prefs.height_max_cm
                )
                status = "match" if ok else "no_match"
            criteria.append(_row("height", status, "height" in must))
        for key, _attr in CULTURAL:
            wanted = {str(pk) for pk in _ids(prefs, key)}
            if not wanted:
                continue
            card_key = CULTURAL_CARD_KEYS[key]
            if card_key not in card:
                status = "not_shared"
            elif card[card_key] is None:
                status = "not_specified"
            else:
                status = "match" if card[card_key]["id"] in wanted else "no_match"
            criteria.append(_row(key, status, key in must))
    considered = [c for c in criteria if c["status"] in ("match", "no_match")]
    return {
        "criteria": criteria,
        "matched": sum(1 for c in considered if c["status"] == "match"),
        "considered": len(considered),
    }
