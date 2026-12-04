from django.contrib import admin

from authentication.models import Role, User, UserRole


@admin.register(User)
class UserAdmin(admin.ModelAdmin):
    list_display = ("full_name", "phone", "email", "status", "created_at")
    search_fields = ("full_name", "email", "phone")
    exclude = ("password",)


admin.site.register(Role)
admin.site.register(UserRole)
