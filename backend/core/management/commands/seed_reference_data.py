"""Load reference data (idempotent: existing rows are updated, nothing is deleted)."""

import phonenumbers
from babel import Locale
from babel.numbers import get_territory_currencies
from django.core.management.base import BaseCommand
from django.db import transaction

from core import models
from core.data import reference as ref


class Command(BaseCommand):
    help = "Seed countries, Indian states, Kerala districts, languages, religions, communities, nakshatras, rashis"

    @transaction.atomic
    def handle(self, *args, **options):
        counts = {
            "countries": self._countries(),
            "locations": self._locations(),
            "languages": self._languages(),
            "religions": self._simple(models.Religion, ref.RELIGIONS),
            "communities": self._communities(),
            "nakshatras": self._numbered(models.Nakshatra, ref.NAKSHATRAS),
            "rashis": self._numbered(models.Rashi, ref.RASHIS),
        }
        for name, count in counts.items():
            self.stdout.write(f"{name}: {count}")
        self.stdout.write(self.style.SUCCESS("Reference data loaded."))

    def _countries(self) -> int:
        en, ml = Locale("en"), Locale("ml")
        n = 0
        for region in sorted(phonenumbers.SUPPORTED_REGIONS):
            name_en = en.territories.get(region)
            if not name_en or len(region) != 2 or region == "001":
                continue
            currencies = get_territory_currencies(region)
            order = ref.PRIORITY_COUNTRIES.index(region) + 1 if region in ref.PRIORITY_COUNTRIES else 1000
            models.Country.objects.update_or_create(
                iso2=region,
                defaults={
                    "name_en": name_en,
                    "name_ml": ml.territories.get(region, ""),
                    "dial_code": f"+{phonenumbers.country_code_for_region(region)}",
                    "default_currency": currencies[0] if currencies else "",
                    "sort_order": order,
                },
            )
            n += 1
        return n

    def _locations(self) -> int:
        india = models.Country.objects.get(iso2="IN")
        n = 0
        for i, (code, name_en, name_ml) in enumerate(ref.INDIAN_STATES, start=1):
            state, _ = models.Location.objects.update_or_create(
                country=india,
                parent=None,
                name_en=name_en,
                defaults={
                    "name_ml": name_ml,
                    "type": models.Location.Type.STATE,
                    "code": code,
                    "sort_order": i,
                },
            )
            n += 1
            if code == "KL":
                for j, (dcode, d_en, d_ml) in enumerate(ref.KERALA_DISTRICTS, start=1):
                    models.Location.objects.update_or_create(
                        country=india,
                        parent=state,
                        name_en=d_en,
                        defaults={
                            "name_ml": d_ml,
                            "type": models.Location.Type.DISTRICT,
                            "code": dcode,
                            "sort_order": j,
                        },
                    )
                    n += 1
        return n

    def _languages(self) -> int:
        en, ml = Locale("en"), Locale("ml")
        for i, code in enumerate(ref.LANGUAGES, start=1):
            models.Language.objects.update_or_create(
                code=code,
                defaults={
                    "name_en": en.languages.get(code, code),
                    "name_ml": ml.languages.get(code) or ref.LANGUAGE_ML_FALLBACK.get(code, ""),
                    "sort_order": i,
                },
            )
        return len(ref.LANGUAGES)

    def _simple(self, model, rows) -> int:
        for i, (code, name_en, name_ml) in enumerate(rows, start=1):
            model.objects.update_or_create(
                code=code, defaults={"name_en": name_en, "name_ml": name_ml, "sort_order": i}
            )
        return len(rows)

    def _numbered(self, model, rows) -> int:
        for i, (code, name_en, name_ml) in enumerate(rows, start=1):
            model.objects.update_or_create(
                code=code, defaults={"number": i, "name_en": name_en, "name_ml": name_ml, "sort_order": i}
            )
        return len(rows)

    def _communities(self) -> int:
        n = 0
        for religion_code, rows in ref.COMMUNITIES.items():
            religion = models.Religion.objects.get(code=religion_code)
            for i, (code, name_en, name_ml) in enumerate(rows, start=1):
                models.Community.objects.update_or_create(
                    religion=religion,
                    code=code,
                    defaults={"name_en": name_en, "name_ml": name_ml, "sort_order": i},
                )
                n += 1
        return n
