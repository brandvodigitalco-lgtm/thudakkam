"""Break-glass Django admin registrations (disabled in production by default).
Day-to-day administration happens in web/admin_dashboard through the audited admin API."""

from django.contrib import admin

from core import models

for model in (
    models.Country,
    models.Location,
    models.Language,
    models.Religion,
    models.Community,
    models.SubCommunity,
    models.Nakshatra,
    models.Rashi,
    models.CMSPage,
    models.TranslationString,
):
    admin.site.register(model)


@admin.register(models.AuditLog)
class AuditLogAdmin(admin.ModelAdmin):
    list_display = ("occurred_at", "action", "actor", "target_type", "target_id")
    list_filter = ("action",)

    def has_change_permission(self, request, obj=None):
        return False

    def has_delete_permission(self, request, obj=None):
        return False
