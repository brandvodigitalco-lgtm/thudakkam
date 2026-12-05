"""Explicit search filters on top of mutual eligibility. An explicit filter on an optional
field (religion, community, sub-community, mother tongue, nakshatra, rashi) excludes profiles that left it blank;
without the filter, blank optional fields stay eligible (D-3)."""

from datetime import date

from django.db.models import Q
from django.utils import timezone
from rest_framework import serializers

from candidates.models import EducationLevel, MaritalStatus


class SearchSerializer(serializers.Serializer):
    age_min = serializers.IntegerField(min_value=18, max_value=99, required=False)
    age_max = serializers.IntegerField(min_value=18, max_value=99, required=False)
    religion = serializers.UUIDField(required=False)
    community = serializers.UUIDField(required=False)
    sub_community = serializers.UUIDField(required=False)
    mother_tongue = serializers.UUIDField(required=False)
    nakshatra = serializers.UUIDField(required=False)
    rashi = serializers.UUIDField(required=False)
    country = serializers.UUIDField(required=False)
    marital_status = serializers.ChoiceField(MaritalStatus.choices, required=False)
    education_level = serializers.ChoiceField(EducationLevel.choices, required=False)
    city = serializers.CharField(max_length=100, required=False)


def _years_ago(years: int, today: date) -> date:
    try:
        return today.replace(year=today.year - years)
    except ValueError:  # 29 February
        return today.replace(year=today.year - years, day=28)


def search_q(params: dict) -> Q:
    q = Q()
    today = timezone.localdate()
    if "age_min" in params:
        q &= Q(date_of_birth__lte=_years_ago(params["age_min"], today))
    if "age_max" in params:
        q &= Q(date_of_birth__gt=_years_ago(params["age_max"] + 1, today))
    for key, field in (
        ("religion", "religion_id"),
        ("community", "community_id"),
        ("sub_community", "sub_community_id"),
        ("mother_tongue", "mother_tongue_id"),
        ("nakshatra", "nakshatra_id"),
        ("rashi", "rashi_id"),
        ("country", "current_country_id"),
        ("marital_status", "marital_status"),
        ("education_level", "education_level"),
    ):
        if key in params:
            q &= Q(**{field: params[key]})
    if params.get("city"):
        q &= Q(city__icontains=params["city"].strip())
    return q
