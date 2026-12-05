"""Seed broker plans with limits only (no prices).

* broker_free: the active fallback plan for approved brokers. Its limits are provisional
  (PHASE_4_REPORT P4D-3) and admin-editable.
* broker_starter / broker_professional / broker_agency: client limits 20 / 100 / 500 and
  daily profile views 200 / 1,000 / 1,000 from the requirements (PROJECT_PLAN I-2,
  DEVELOPMENT_ROADMAP §5). They are created INACTIVE with no price: final prices are decision
  D-2, and a paid plan cannot be activated until an admin adds a price.
Reversible: the reverse step deletes only these codes, and only if no subscription uses them.
"""

from django.db import migrations

PLANS = [
    ("broker_free", "Free", "സൗജന്യം", True, True, 0, 2, 50, 20),
    ("broker_starter", "Starter", "സ്റ്റാർട്ടർ", False, False, 10, 20, 200, None),
    ("broker_professional", "Professional", "പ്രൊഫഷണൽ", False, False, 20, 100, 1000, None),
    ("broker_agency", "Agency", "ഏജൻസി", False, False, 30, 500, 1000, None),
]


def seed(apps, schema_editor):
    Plan = apps.get_model("subscriptions", "Plan")
    for code, en, ml, free, active, order, clients, views, suggestions in PLANS:
        Plan.objects.get_or_create(
            code=code,
            defaults={
                "audience": "broker",
                "name_en": en,
                "name_ml": ml,
                "is_free": free,
                "is_active": active,
                "sort_order": order,
                "max_clients": clients,
                "daily_profile_views": views,
                "monthly_suggestions": suggestions,
            },
        )


def unseed(apps, schema_editor):
    Plan = apps.get_model("subscriptions", "Plan")
    Plan.objects.filter(code__in=[p[0] for p in PLANS], subscriptions__isnull=True).delete()


class Migration(migrations.Migration):
    dependencies = [("subscriptions", "0001_initial")]
    operations = [migrations.RunPython(seed, unseed)]
