"""Phase 6: grant the new billing permissions to the finance admin role.

Additive and reversible: the reverse removes only these three grants."""

from django.db import migrations

NEW = ["payments.refund", "subscriptions.view", "subscriptions.adjust"]


def grant(apps, schema_editor):
    Role = apps.get_model("authentication", "Role")
    RolePermission = apps.get_model("authentication", "RolePermission")
    role = Role.objects.filter(code="finance_admin").first()
    if role is None:
        return
    for perm in NEW:
        RolePermission.objects.get_or_create(role=role, permission=perm)


def revoke(apps, schema_editor):
    apps.get_model("authentication", "RolePermission").objects.filter(
        role__code="finance_admin", permission__in=NEW
    ).delete()


class Migration(migrations.Migration):
    dependencies = [("authentication", "0006_account_deletion_requests")]

    operations = [migrations.RunPython(grant, revoke)]
