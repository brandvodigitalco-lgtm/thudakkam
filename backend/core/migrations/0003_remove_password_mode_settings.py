"""D-16 (final): passwords are mandatory, so the optional-password settings no longer exist.

Deletes any saved override rows for them. Reversing restores nothing (the code no longer reads
these keys); the rows only ever held configuration, never personal data."""

from django.db import migrations

RETIRED_KEYS = ["auth.password_mode", "auth.password_required_roles"]


def delete_retired(apps, schema_editor):
    apps.get_model("core", "PlatformSetting").objects.filter(key__in=RETIRED_KEYS).delete()


class Migration(migrations.Migration):
    dependencies = [("core", "0002_consent_audit_occurred_at_default")]

    operations = [migrations.RunPython(delete_retired, migrations.RunPython.noop)]
