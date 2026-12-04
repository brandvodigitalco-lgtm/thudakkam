from rest_framework import serializers

from core import models


class LocalisedSerializer(serializers.ModelSerializer):
    name = serializers.CharField(read_only=True)


class CountrySerializer(LocalisedSerializer):
    class Meta:
        model = models.Country
        fields = ["id", "iso2", "name", "name_en", "name_ml", "dial_code", "default_currency"]


class LocationSerializer(LocalisedSerializer):
    class Meta:
        model = models.Location
        fields = ["id", "country", "parent", "type", "code", "name", "name_en", "name_ml"]


class LanguageSerializer(LocalisedSerializer):
    class Meta:
        model = models.Language
        fields = ["id", "code", "name", "name_en", "name_ml"]


class ReligionSerializer(LocalisedSerializer):
    class Meta:
        model = models.Religion
        fields = ["id", "code", "name", "name_en", "name_ml"]


class CommunitySerializer(LocalisedSerializer):
    class Meta:
        model = models.Community
        fields = ["id", "religion", "code", "name", "name_en", "name_ml"]


class SubCommunitySerializer(LocalisedSerializer):
    class Meta:
        model = models.SubCommunity
        fields = ["id", "community", "code", "name", "name_en", "name_ml"]


class NakshatraSerializer(LocalisedSerializer):
    class Meta:
        model = models.Nakshatra
        fields = ["id", "number", "code", "name", "name_en", "name_ml"]


class RashiSerializer(LocalisedSerializer):
    class Meta:
        model = models.Rashi
        fields = ["id", "number", "code", "name", "name_en", "name_ml"]


class CMSPagePublicSerializer(serializers.ModelSerializer):
    class Meta:
        model = models.CMSPage
        fields = ["slug", "locale", "title", "body", "version", "published_at"]
