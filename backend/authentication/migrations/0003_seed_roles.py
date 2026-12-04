from django.db import migrations

ROLES = [
    ("candidate", "Candidate", "ഉദ്യോഗാർത്ഥി", False),
    ("guardian", "Parent / guardian", "രക്ഷിതാവ്", False),
    ("broker_owner", "Marriage broker", "വിവാഹ ബ്രോക്കർ", False),
    ("broker_staff", "Broker staff", "ബ്രോക്കർ സ്റ്റാഫ്", False),
    ("moderator", "Moderator", "മോഡറേറ്റർ", True),
    ("verification_officer", "Verification officer", "പരിശോധനാ ഉദ്യോഗസ്ഥൻ", True),
    ("finance_admin", "Finance admin", "ഫിനാൻസ് അഡ്മിൻ", True),
    ("support_admin", "Support admin", "സപ്പോർട്ട് അഡ്മിൻ", True),
    ("super_admin", "Super admin", "സൂപ്പർ അഡ്മിൻ", True),
]


def seed(apps, schema_editor):
    Role = apps.get_model("authentication", "Role")
    for code, name_en, name_ml, privileged in ROLES:
        Role.objects.update_or_create(
            code=code, defaults={"name_en": name_en, "name_ml": name_ml, "is_privileged": privileged}
        )


def unseed(apps, schema_editor):
    apps.get_model("authentication", "Role").objects.filter(code__in=[r[0] for r in ROLES]).delete()


class Migration(migrations.Migration):
    dependencies = [("authentication", "0002_initial")]
    operations = [migrations.RunPython(seed, unseed)]
