"""Field groups of a candidate profile. Delegated editing is authorised per section; the
identity fields can only be changed by the candidate (guardians may *suggest* changes)."""

SECTIONS: dict[str, tuple[str, ...]] = {
    "identity": ("display_name", "gender", "date_of_birth", "marital_status"),
    "personal": ("height_cm", "diet", "mother_tongue"),
    "religion": ("religion", "community", "sub_community"),
    "location": ("current_country", "current_state", "city"),
    "education_career": ("education_level", "field_of_study", "occupation", "employer_type"),
    "about": ("about",),
    "family": ("family_type", "father_occupation", "mother_occupation", "siblings", "about_family"),
    "horoscope": ("nakshatra", "rashi"),
}

# Sections a guardian may be granted direct edit rights to (scope edit_profile, `fields`).
DELEGATE_EDITABLE_SECTIONS: tuple[str, ...] = tuple(s for s in SECTIONS if s != "identity")
# Identity fields: suggestion-only for delegates.
SUGGESTION_ONLY_SECTIONS: tuple[str, ...] = ("identity",)

FIELD_TO_SECTION: dict[str, str] = {f: s for s, fields in SECTIONS.items() for f in fields}
PROFILE_FIELDS: tuple[str, ...] = tuple(FIELD_TO_SECTION)

FK_FIELDS = {
    "mother_tongue": "core.Language",
    "religion": "core.Religion",
    "community": "core.Community",
    "sub_community": "core.SubCommunity",
    "current_country": "core.Country",
    "current_state": "core.Location",
    "nakshatra": "core.Nakshatra",
    "rashi": "core.Rashi",
}

# Fields used for the completeness score (optional cultural fields never count, D-3).
COMPLETENESS_FIELDS = (
    "display_name",
    "gender",
    "date_of_birth",
    "marital_status",
    "height_cm",
    "mother_tongue",
    "current_country",
    "city",
    "education_level",
    "occupation",
    "about",
    "family_type",
)
# Required before submission for review.
REQUIRED_FOR_SUBMISSION = (
    "display_name",
    "gender",
    "date_of_birth",
    "marital_status",
    "current_country",
    "city",
)

PREFERENCE_FIELDS = (
    "seeking_genders",
    "age_min",
    "age_max",
    "height_min_cm",
    "height_max_cm",
    "marital_statuses",
    "countries",
    "religions",
    "communities",
    "sub_communities",
    "mother_tongues",
    "nakshatras",
    "rashis",
    "must_have",
    "include_unspecified",
    "about_partner",
)
PREFERENCE_M2M = (
    "countries",
    "religions",
    "communities",
    "sub_communities",
    "mother_tongues",
    "nakshatras",
    "rashis",
)
# Keys that may appear in must_have / include_unspecified.
OPTIONAL_FILTER_KEYS = (
    "height",
    "religions",
    "communities",
    "sub_communities",
    "mother_tongues",
    "nakshatras",
    "rashis",
)
