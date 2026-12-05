"""Phase 6: individual (candidate) plans.

* `individual_free` is active and keeps today's behaviour: the daily interest limit is copied
  from the platform setting `interests.daily_limit` if an admin changed it (else 10), the
  shortlist is unlimited and advanced search filters stay available.
* `individual_premium` is created INACTIVE with no price. Its limits are the roadmap
  proposal (30 interests/day) and are provisional until the product owner decides D-2. An
  admin must add a price and activate it; nothing here is a final price.

Reversible: the reverse deletes the two plans only if no subscription refers to them.
"""

from django.db import migrations


def seed(apps, schema_editor):
    Plan = apps.get_model("subscriptions", "Plan")
    PlatformSetting = apps.get_model("core", "PlatformSetting")
    row = PlatformSetting.objects.filter(key="interests.daily_limit").first()
    daily = row.value if row is not None and isinstance(row.value, int) else 10
    Plan.objects.get_or_create(
        code="individual_free",
        defaults=dict(
            audience="individual",
            name_en="Free",
            name_ml="സൗജന്യം",
            description_en="Create your profile, discover matches and send interests.",
            description_ml="പ്രൊഫൈൽ ഉണ്ടാക്കുക, അനുയോജ്യരെ കണ്ടെത്തുക, താൽപ്പര്യം അയയ്ക്കുക.",
            is_free=True,
            is_active=True,
            sort_order=0,
            daily_interests=daily,
            max_shortlist=None,
            advanced_search=True,
        ),
    )
    Plan.objects.get_or_create(
        code="individual_premium",
        defaults=dict(
            audience="individual",
            name_en="Premium",
            name_ml="പ്രീമിയം",
            description_en="More interests each day. Limits and price are set by THUDAKKAM before launch.",
            description_ml="ദിവസവും കൂടുതൽ താൽപ്പര്യങ്ങൾ. പരിധികളും വിലയും ലോഞ്ചിന് മുമ്പ് തീരുമാനിക്കും.",
            is_free=False,
            is_active=False,
            sort_order=10,
            daily_interests=30,
            max_shortlist=None,
            advanced_search=True,
        ),
    )


def unseed(apps, schema_editor):
    Plan = apps.get_model("subscriptions", "Plan")
    Subscription = apps.get_model("subscriptions", "Subscription")
    codes = ["individual_free", "individual_premium"]
    if Subscription.objects.filter(plan__code__in=codes).exists():
        raise RuntimeError("Individual plans are in use; refusing to delete them.")
    Plan.objects.filter(code__in=codes).delete()


class Migration(migrations.Migration):
    dependencies = [
        ("subscriptions", "0003_phase6_billing"),
        ("core", "0001_initial"),
    ]

    operations = [migrations.RunPython(seed, unseed)]
