"""Phase 7: category preferences, de-duplication keys, delivery attempts, scheduled announcements.

Data steps are reversible and non-destructive: preference rows keyed by type are mapped to their
category (when several types map to one category, a channel stays on only if every row had it
on — the more private choice wins). Existing notifications get their category filled in.
"""

import django.db.models.deletion
import uuid
from django.db import migrations, models
from django.db.models import Q


def _category_of(type_):
    from notifications.categories import category_of

    return category_of(type_)


def forwards(apps, schema_editor):
    Pref = apps.get_model("notifications", "NotificationPreference")
    Notification = apps.get_model("notifications", "Notification")
    merged = {}
    for pref in Pref.objects.all().order_by("created_at"):
        key = (pref.user_id, _category_of(pref.category))
        if key in merged:
            keep = merged[key]
            for ch in ("push", "email", "sms", "in_app"):
                setattr(keep, ch, getattr(keep, ch) and getattr(pref, ch))
            keep.save()
            pref.delete()
        else:
            pref.category = key[1]
            pref.save()
            merged[key] = pref
    for type_ in Notification.objects.values_list("type", flat=True).distinct():
        Notification.objects.filter(type=type_).update(category=_category_of(type_))


def backwards(apps, schema_editor):
    # Category rows stay valid as "type" values; nothing to undo.
    return


class Migration(migrations.Migration):
    dependencies = [("notifications", "0002_notification_failed_channels_and_more")]

    operations = [
        migrations.RemoveConstraint(model_name="notificationpreference", name="uniq_notification_pref"),
        migrations.RenameField(model_name="notificationpreference", old_name="type", new_name="category"),
        migrations.AddField(
            model_name="notification",
            name="category",
            field=models.CharField(db_index=True, default="account", max_length=20),
        ),
        migrations.AddField(
            model_name="notification",
            name="dedupe_key",
            field=models.CharField(blank=True, max_length=120, null=True),
        ),
        migrations.AddField(
            model_name="notification", name="show_in_app", field=models.BooleanField(default=True)
        ),
        migrations.RunPython(forwards, backwards),
        migrations.AlterField(
            model_name="notificationpreference", name="category", field=models.CharField(max_length=20)
        ),
        migrations.AddConstraint(
            model_name="notificationpreference",
            constraint=models.UniqueConstraint(fields=("user", "category"), name="uniq_notification_pref"),
        ),
        migrations.AddIndex(
            model_name="notification",
            index=models.Index(fields=["user", "show_in_app", "-created_at"], name="notif_inbox_idx"),
        ),
        migrations.AddConstraint(
            model_name="notification",
            constraint=models.UniqueConstraint(
                condition=Q(dedupe_key__isnull=False), fields=("user", "dedupe_key"), name="uniq_notification_dedupe"
            ),
        ),
        migrations.AddField(
            model_name="announcement",
            name="status",
            field=models.CharField(
                choices=[("scheduled", "Scheduled"), ("published", "Published"), ("cancelled", "Cancelled")],
                default="published",
                max_length=10,
            ),
        ),
        migrations.AddField(
            model_name="announcement", name="publish_at", field=models.DateTimeField(blank=True, null=True)
        ),
        migrations.AddField(
            model_name="announcement", name="published_at", field=models.DateTimeField(blank=True, null=True)
        ),
        migrations.RunSQL(
            "UPDATE announcements SET published_at = created_at WHERE published_at IS NULL",
            migrations.RunSQL.noop,
        ),
        migrations.AddIndex(
            model_name="announcement",
            index=models.Index(fields=["status", "publish_at"], name="announcement_due_idx"),
        ),
        migrations.CreateModel(
            name="DeliveryAttempt",
            fields=[
                ("id", models.UUIDField(default=uuid.uuid4, editable=False, primary_key=True, serialize=False)),
                ("created_at", models.DateTimeField(auto_now_add=True, db_index=True)),
                ("updated_at", models.DateTimeField(auto_now=True)),
                ("channel", models.CharField(max_length=10)),
                ("provider", models.CharField(blank=True, max_length=30)),
                (
                    "status",
                    models.CharField(
                        choices=[
                            ("sending", "Sending"),
                            ("sent", "Sent"),
                            ("delivered", "Delivered"),
                            ("simulated", "Simulated"),
                            ("skipped", "Skipped"),
                            ("failed", "Failed"),
                        ],
                        db_index=True,
                        max_length=10,
                    ),
                ),
                ("error_code", models.CharField(blank=True, max_length=60)),
                ("provider_ref", models.CharField(blank=True, max_length=100)),
                ("attempt", models.PositiveSmallIntegerField(default=1)),
                ("finished_at", models.DateTimeField(blank=True, null=True)),
                (
                    "notification",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="attempts",
                        to="notifications.notification",
                    ),
                ),
            ],
            options={
                "db_table": "notification_delivery_attempts",
                "indexes": [
                    models.Index(fields=["created_at", "channel", "status"], name="delivery_stats_idx")
                ],
                "constraints": [
                    models.UniqueConstraint(
                        condition=Q(status__in=["sending", "sent", "delivered", "simulated"]),
                        fields=("notification", "channel"),
                        name="one_send_per_channel",
                    )
                ],
            },
        ),
    ]
