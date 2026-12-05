"""All admin endpoints live under /api/v1/admin/ and require a privileged role + MFA."""

from django.urls import path

from authentication import admin_api as users
from brokers import admin_api as brokers
from candidates import admin_api as profiles
from core import admin_api as core_admin

urlpatterns = [
    path("dashboard/", core_admin.AdminDashboard.as_view(), name="admin-dashboard"),
    path("users/", users.AdminUserList.as_view(), name="admin-users"),
    path("users/<uuid:user_id>/", users.AdminUserDetail.as_view(), name="admin-user"),
    path("users/<uuid:user_id>/suspend/", users.AdminUserSuspend.as_view(), name="admin-user-suspend"),
    path(
        "users/<uuid:user_id>/reactivate/", users.AdminUserReactivate.as_view(), name="admin-user-reactivate"
    ),
    path("users/<uuid:user_id>/roles/", users.AdminUserRoles.as_view(), name="admin-user-roles"),
    path(
        "users/<uuid:user_id>/roles/<str:role_code>/",
        users.AdminUserRoleRevoke.as_view(),
        name="admin-user-role",
    ),
    path("audit-logs/", core_admin.AdminAuditLogList.as_view(), name="admin-audit-logs"),
    path("reference/<slug:kind>/", core_admin.AdminReferenceList.as_view(), name="admin-reference"),
    path(
        "reference/<slug:kind>/<uuid:pk>/",
        core_admin.AdminReferenceDetail.as_view(),
        name="admin-reference-detail",
    ),
    path("translations/", core_admin.AdminTranslationList.as_view(), name="admin-translations"),
    path("translations/<uuid:pk>/", core_admin.AdminTranslationDetail.as_view(), name="admin-translation"),
    path("cms/pages/", core_admin.AdminCMSPageList.as_view(), name="admin-cms-pages"),
    path("cms/pages/<uuid:pk>/publish/", core_admin.AdminCMSPagePublish.as_view(), name="admin-cms-publish"),
    path("settings/", core_admin.AdminSettings.as_view(), name="admin-settings"),
    path("profiles/", profiles.AdminProfileList.as_view(), name="admin-profiles"),
    path(
        "profiles/<uuid:pk>/decision/", profiles.AdminProfileDecision.as_view(), name="admin-profile-decision"
    ),
    path("photos/", profiles.AdminPhotoList.as_view(), name="admin-photos"),
    path("photos/<uuid:pk>/decision/", profiles.AdminPhotoDecision.as_view(), name="admin-photo-decision"),
    path("photos/<uuid:pk>/file/", profiles.AdminPhotoFile.as_view(), name="admin-photo-file"),
    path("brokers/", brokers.AdminBrokerList.as_view(), name="admin-brokers"),
    path("brokers/reports/", brokers.AdminBrokerReportList.as_view(), name="admin-broker-reports"),
    path("brokers/reports/<uuid:pk>/", brokers.AdminBrokerReportDetail.as_view(), name="admin-broker-report"),
    path("brokers/<uuid:pk>/", brokers.AdminBrokerDetail.as_view(), name="admin-broker"),
    path("brokers/<uuid:pk>/decision/", brokers.AdminBrokerDecision.as_view(), name="admin-broker-decision"),
    path("brokers/<uuid:pk>/activity/", brokers.AdminBrokerActivity.as_view(), name="admin-broker-activity"),
    path("plans/", brokers.AdminPlanList.as_view(), name="admin-plans"),
    path("plans/<uuid:pk>/", brokers.AdminPlanDetail.as_view(), name="admin-plan"),
    path("plans/<uuid:pk>/prices/", brokers.AdminPlanPriceList.as_view(), name="admin-plan-prices"),
    path(
        "plans/<uuid:pk>/prices/<uuid:price_id>/deactivate/",
        brokers.AdminPlanPriceDeactivate.as_view(),
        name="admin-plan-price-deactivate",
    ),
]
