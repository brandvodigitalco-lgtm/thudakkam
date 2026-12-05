"""Serializers for candidate profiles. Read serializers are allow-lists: account credentials
(phone, email, password), verification state and internal fields never appear, and the
member-facing card applies the owner's privacy settings."""

from django.utils.translation import gettext_lazy as _
from rest_framework import serializers

from candidates import fields as F
from candidates.models import (
    CandidateProfile,
    EducationLevel,
    MaritalStatus,
    PartnerPreferences,
    ProfilePhoto,
    ProfilePrivacySettings,
)
from candidates.services import age_on
from core import platform_settings as ps
from core.models import Community, Country, Language, Location, Nakshatra, Rashi, Religion, SubCommunity


def ref(obj):
    return None if obj is None else {"id": str(obj.pk), "name": obj.name}


def _active(model):
    return model.objects.filter(is_active=True)


class ProfileWriteSerializer(serializers.Serializer):
    """Validates a partial update. Callers pass only the fields the actor may change."""

    display_name = serializers.CharField(max_length=100, required=False, allow_blank=True)
    gender = serializers.CharField(max_length=20, required=False, allow_blank=True)
    date_of_birth = serializers.DateField(required=False, allow_null=True)
    marital_status = serializers.ChoiceField(MaritalStatus.choices, required=False, allow_blank=True)
    height_cm = serializers.IntegerField(min_value=90, max_value=250, required=False, allow_null=True)
    diet = serializers.ChoiceField(CandidateProfile.Diet.choices, required=False, allow_blank=True)
    mother_tongue = serializers.PrimaryKeyRelatedField(
        queryset=_active(Language), required=False, allow_null=True
    )
    religion = serializers.PrimaryKeyRelatedField(queryset=_active(Religion), required=False, allow_null=True)
    community = serializers.PrimaryKeyRelatedField(
        queryset=_active(Community), required=False, allow_null=True
    )
    sub_community = serializers.PrimaryKeyRelatedField(
        queryset=_active(SubCommunity), required=False, allow_null=True
    )
    current_country = serializers.PrimaryKeyRelatedField(
        queryset=_active(Country), required=False, allow_null=True
    )
    current_state = serializers.PrimaryKeyRelatedField(
        queryset=_active(Location).filter(type="state"), required=False, allow_null=True
    )
    city = serializers.CharField(max_length=100, required=False, allow_blank=True)
    education_level = serializers.ChoiceField(EducationLevel.choices, required=False, allow_blank=True)
    field_of_study = serializers.CharField(max_length=120, required=False, allow_blank=True)
    occupation = serializers.CharField(max_length=120, required=False, allow_blank=True)
    employer_type = serializers.ChoiceField(
        CandidateProfile.EmployerType.choices, required=False, allow_blank=True
    )
    about = serializers.CharField(max_length=2000, required=False, allow_blank=True)
    family_type = serializers.ChoiceField(
        CandidateProfile.FamilyType.choices, required=False, allow_blank=True
    )
    father_occupation = serializers.CharField(max_length=120, required=False, allow_blank=True)
    mother_occupation = serializers.CharField(max_length=120, required=False, allow_blank=True)
    siblings = serializers.CharField(max_length=200, required=False, allow_blank=True)
    about_family = serializers.CharField(max_length=2000, required=False, allow_blank=True)
    nakshatra = serializers.PrimaryKeyRelatedField(
        queryset=_active(Nakshatra), required=False, allow_null=True
    )
    rashi = serializers.PrimaryKeyRelatedField(queryset=_active(Rashi), required=False, allow_null=True)

    def __init__(self, *args, instance_profile: CandidateProfile | None = None, **kwargs):
        self.profile = instance_profile
        super().__init__(*args, **kwargs)

    def validate_gender(self, value):
        if value and value not in ps.get("profile.gender_options"):
            raise serializers.ValidationError(_("Choose a valid option."))
        return value

    def validate_date_of_birth(self, value):
        if value is not None and (age_on(value) or 0) < 18:
            raise serializers.ValidationError(_("You must be 18 or older to use THUDAKKAM."))
        return value

    def validate(self, attrs):
        def current(name):
            if name in attrs:
                return attrs[name]
            return getattr(self.profile, name, None) if self.profile else None

        religion, community, sub = current("religion"), current("community"), current("sub_community")
        if community is not None and religion is not None and community.religion_id != religion.pk:
            raise serializers.ValidationError(
                {"community": [_("This community does not belong to the religion.")]}
            )
        if sub is not None and (community is None or sub.community_id != community.pk):
            raise serializers.ValidationError(
                {"sub_community": [_("This sub-community does not belong to the community.")]}
            )
        country, state = current("current_country"), current("current_state")
        if state is not None and (country is None or state.country_id != country.pk):
            raise serializers.ValidationError(
                {"current_state": [_("This state does not belong to the country.")]}
            )
        return attrs


def profile_data(profile: CandidateProfile, *, sections=None) -> dict:
    """Full profile for the owner or an authorised delegate. `sections` limits the output."""
    out = {
        "id": str(profile.pk),
        "profile_code": profile.profile_code,
        "status": profile.status,
        "status_reason_text": profile.status_reason_text,
        "completeness_pct": profile.completeness_pct,
        "version": profile.version,
        "age": age_on(profile.date_of_birth),
    }
    for section, names in F.SECTIONS.items():
        if sections is not None and section not in sections:
            continue
        for name in names:
            value = getattr(profile, name)
            if name in F.FK_FIELDS:
                value = ref(value)
            elif hasattr(value, "isoformat"):
                value = value.isoformat()
            out[name] = value
    return out


class PreferencesWriteSerializer(serializers.Serializer):
    seeking_genders = serializers.ListField(
        child=serializers.CharField(max_length=20), required=False, max_length=10
    )
    age_min = serializers.IntegerField(min_value=18, max_value=99, required=False, allow_null=True)
    age_max = serializers.IntegerField(min_value=18, max_value=99, required=False, allow_null=True)
    height_min_cm = serializers.IntegerField(min_value=90, max_value=250, required=False, allow_null=True)
    height_max_cm = serializers.IntegerField(min_value=90, max_value=250, required=False, allow_null=True)
    marital_statuses = serializers.ListField(
        child=serializers.ChoiceField(MaritalStatus.choices), required=False
    )
    countries = serializers.PrimaryKeyRelatedField(queryset=_active(Country), many=True, required=False)
    religions = serializers.PrimaryKeyRelatedField(queryset=_active(Religion), many=True, required=False)
    communities = serializers.PrimaryKeyRelatedField(queryset=_active(Community), many=True, required=False)
    sub_communities = serializers.PrimaryKeyRelatedField(
        queryset=_active(SubCommunity), many=True, required=False
    )
    mother_tongues = serializers.PrimaryKeyRelatedField(queryset=_active(Language), many=True, required=False)
    nakshatras = serializers.PrimaryKeyRelatedField(queryset=_active(Nakshatra), many=True, required=False)
    rashis = serializers.PrimaryKeyRelatedField(queryset=_active(Rashi), many=True, required=False)
    must_have = serializers.ListField(child=serializers.ChoiceField(F.OPTIONAL_FILTER_KEYS), required=False)
    include_unspecified = serializers.DictField(child=serializers.BooleanField(), required=False)
    about_partner = serializers.CharField(max_length=1000, required=False, allow_blank=True)

    def __init__(self, *args, instance_prefs: PartnerPreferences | None = None, **kwargs):
        self.prefs = instance_prefs
        super().__init__(*args, **kwargs)

    def validate_seeking_genders(self, value):
        options = ps.get("profile.gender_options")
        if any(v not in options for v in value):
            raise serializers.ValidationError(_("Choose a valid option."))
        return sorted(set(value))

    def validate_include_unspecified(self, value):
        if any(k not in F.OPTIONAL_FILTER_KEYS for k in value):
            raise serializers.ValidationError(_("Choose a valid option."))
        return value

    def validate(self, attrs):
        lo = attrs.get("age_min", getattr(self.prefs, "age_min", None))
        hi = attrs.get("age_max", getattr(self.prefs, "age_max", None))
        if lo and hi and lo > hi:
            raise serializers.ValidationError({"age_min": [_("Minimum age must not be above maximum age.")]})
        lo = attrs.get("height_min_cm", getattr(self.prefs, "height_min_cm", None))
        hi = attrs.get("height_max_cm", getattr(self.prefs, "height_max_cm", None))
        if lo and hi and lo > hi:
            raise serializers.ValidationError(
                {"height_min_cm": [_("Minimum height must not be above maximum height.")]}
            )
        for key in ("must_have", "marital_statuses"):
            if key in attrs:
                attrs[key] = sorted(set(attrs[key]))
        return attrs


def preferences_data(prefs: PartnerPreferences) -> dict:
    return {
        "seeking_genders": prefs.seeking_genders,
        "age_min": prefs.age_min,
        "age_max": prefs.age_max,
        "height_min_cm": prefs.height_min_cm,
        "height_max_cm": prefs.height_max_cm,
        "marital_statuses": prefs.marital_statuses,
        "countries": [ref(o) for o in prefs.countries.all()],
        "religions": [ref(o) for o in prefs.religions.all()],
        "communities": [ref(o) for o in prefs.communities.all()],
        "sub_communities": [ref(o) for o in prefs.sub_communities.all()],
        "mother_tongues": [ref(o) for o in prefs.mother_tongues.all()],
        "nakshatras": [ref(o) for o in prefs.nakshatras.all()],
        "rashis": [ref(o) for o in prefs.rashis.all()],
        "must_have": prefs.must_have,
        "include_unspecified": prefs.include_unspecified,
        "about_partner": prefs.about_partner,
        "version": prefs.version,
    }


class PrivacySerializer(serializers.ModelSerializer):
    profile_visibility = serializers.ChoiceField(["members", "hidden"], required=False)
    photo_visibility = serializers.ChoiceField(["members", "after_interest", "after_mutual"], required=False)
    cultural_visibility = serializers.ChoiceField(ProfilePrivacySettings.Visibility.choices, required=False)
    family_visibility = serializers.ChoiceField(ProfilePrivacySettings.Visibility.choices, required=False)
    contact_visibility = serializers.ChoiceField(["nobody", "mutual_connections"], required=False)
    interest_permission = serializers.ChoiceField(["all_eligible", "nobody"], required=False)

    class Meta:
        model = ProfilePrivacySettings
        fields = [
            "profile_visibility",
            "photo_visibility",
            "cultural_visibility",
            "family_visibility",
            "contact_visibility",
            "interest_permission",
        ]


def photo_data(photo: ProfilePhoto, *, include_moderation: bool = True) -> dict:
    out = {
        "id": str(photo.pk),
        "is_primary": photo.is_primary,
        "width": photo.width,
        "height": photo.height,
        "created_at": photo.created_at.isoformat(),
    }
    if include_moderation:
        out["moderation_status"] = photo.moderation_status
        out["uploaded_by_self"] = photo.uploaded_by_id == photo.profile.owner_user_id
    return out


LEVELS = {"members": 0, "after_interest": 1, "after_mutual": 2, "only_me": 99}


CARD_RELATIONS = (
    "privacy",
    "current_country",
    "mother_tongue",
    "religion",
    "community",
    "sub_community",
    "nakshatra",
    "rashi",
)


def preload_member_cards(profiles) -> None:
    """Load what `member_card` reads for many profiles in a fixed number of queries: the related
    reference rows (skipped when already loaded) and each profile's approved primary photo."""
    from django.db.models import prefetch_related_objects

    profiles = [p for p in profiles if p is not None]
    if not profiles:
        return
    prefetch_related_objects(profiles, *CARD_RELATIONS)
    photos = dict(
        ProfilePhoto.objects.filter(
            profile_id__in={p.pk for p in profiles}, moderation_status="approved", is_primary=True
        ).values_list("profile_id", "pk")
    )
    for p in profiles:
        p._primary_photo_id = photos.get(p.pk)


def member_card(target: CandidateProfile, *, level: str, extras: dict | None = None) -> dict:
    """What another member (or a guardian searching for them) may see about `target`.
    Never includes full name, phone, email, exact date of birth or internal state."""
    privacy = getattr(target, "privacy", None)
    rank = LEVELS[level]

    def allowed(setting: str) -> bool:
        return privacy is None or rank >= LEVELS[getattr(privacy, setting)]

    card = {
        "id": str(target.pk),
        "profile_code": target.profile_code,
        "display_name": target.display_name,
        "age": age_on(target.date_of_birth),
        "gender": target.gender,
        "height_cm": target.height_cm,
        "marital_status": target.marital_status,
        "city": target.city,
        "current_country": ref(target.current_country),
        "education_level": target.education_level,
        "occupation": target.occupation,
        "mother_tongue": ref(target.mother_tongue),
        "about": target.about,
        "primary_photo_id": None,
    }
    if allowed("cultural_visibility"):
        card.update(
            religion=ref(target.religion),
            community=ref(target.community),
            sub_community=ref(target.sub_community),
            nakshatra=ref(target.nakshatra),
            rashi=ref(target.rashi),
        )
    if allowed("family_visibility"):
        card.update(
            family_type=target.family_type,
            father_occupation=target.father_occupation,
            mother_occupation=target.mother_occupation,
            siblings=target.siblings,
            about_family=target.about_family,
        )
    if allowed("photo_visibility"):
        if hasattr(target, "_primary_photo_id"):  # set by preload_member_cards
            primary_id = target._primary_photo_id
        else:
            primary_id = (
                target.photos.filter(moderation_status="approved", is_primary=True)
                .values_list("pk", flat=True)
                .first()
            )
        card["primary_photo_id"] = str(primary_id) if primary_id else None
    if extras:
        card.update(extras)
    return card
