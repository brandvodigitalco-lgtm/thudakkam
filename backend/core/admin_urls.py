"""All admin endpoints live under /api/v1/admin/ and require a privileged role + MFA."""

from django.urls import path

from authentication import access_review
from authentication import admin_api as users
from brokers import admin_api as brokers
from candidates import admin_api as profiles
from core import admin_api as core_admin
from moderation import admin_api as moderation
from notifications import admin_api as notifications
from payments import admin_api as payments_admin
from subscriptions import admin_api as billing
from support import admin_api as support
from verification import admin_api as verification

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
        "users/<uuid:user_id>/deactivate/", users.AdminUserDeactivate.as_view(), name="admin-user-deactivate"
    ),
    path("users/<uuid:user_id>/recovery/", users.AdminUserRecovery.as_view(), name="admin-user-recovery"),
    path("users/<uuid:user_id>/history/", users.AdminUserHistory.as_view(), name="admin-user-history"),
    path("deletion-requests/", users.AdminDeletionRequestList.as_view(), name="admin-deletion-requests"),
    path(
        "deletion-requests/<uuid:pk>/decision/",
        users.AdminDeletionRequestDecision.as_view(),
        name="admin-deletion-request-decision",
    ),
    path(
        "users/<uuid:user_id>/roles/<str:role_code>/",
        users.AdminUserRoleRevoke.as_view(),
        name="admin-user-role",
    ),
    path("roles/", users.AdminRoleList.as_view(), name="admin-roles"),
    path("access-review/", access_review.AdminAccessReview.as_view(), name="admin-access-review"),
    path(
        "roles/<str:role_code>/permissions/",
        users.AdminRolePermissions.as_view(),
        name="admin-role-permissions",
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
    path("settings/history/", core_admin.AdminSettingHistory.as_view(), name="admin-settings-history"),
    path(
        "settings/history/<uuid:pk>/rollback/",
        core_admin.AdminSettingRollback.as_view(),
        name="admin-settings-rollback",
    ),
    path("profiles/", profiles.AdminProfileList.as_view(), name="admin-profiles"),
    path("profiles/<uuid:pk>/", profiles.AdminProfileDetail.as_view(), name="admin-profile"),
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
    path("plans/", billing.AdminPlanList.as_view(), name="admin-plans"),
    path("plans/<uuid:pk>/", billing.AdminPlanDetail.as_view(), name="admin-plan"),
    path("plans/<uuid:pk>/archive/", billing.AdminPlanArchive.as_view(), name="admin-plan-archive"),
    path("plans/<uuid:pk>/prices/", billing.AdminPlanPriceList.as_view(), name="admin-plan-prices"),
    path(
        "plans/<uuid:pk>/prices/<uuid:price_id>/deactivate/",
        billing.AdminPlanPriceDeactivate.as_view(),
        name="admin-plan-price-deactivate",
    ),
    path("subscriptions/", billing.AdminSubscriptionList.as_view(), name="admin-subscriptions"),
    path(
        "billing/members/<uuid:user_id>/", billing.AdminMemberBilling.as_view(), name="admin-member-billing"
    ),
    path(
        "billing/members/<uuid:user_id>/adjust/",
        billing.AdminMemberAdjust.as_view(),
        name="admin-member-billing-adjust",
    ),
    path("payments/", payments_admin.AdminPaymentList.as_view(), name="admin-payments"),
    path("payments/<uuid:pk>/", payments_admin.AdminPaymentDetail.as_view(), name="admin-payment"),
    path(
        "payments/<uuid:pk>/refund/", payments_admin.AdminPaymentRefund.as_view(), name="admin-payment-refund"
    ),
    path("verification/", verification.AdminVerificationList.as_view(), name="admin-verification"),
    path(
        "verification/<uuid:pk>/",
        verification.AdminVerificationDetail.as_view(),
        name="admin-verification-case",
    ),
    path(
        "verification/<uuid:pk>/assign/",
        verification.AdminVerificationAssign.as_view(),
        name="admin-verification-assign",
    ),
    path(
        "verification/<uuid:pk>/decision/",
        verification.AdminVerificationDecision.as_view(),
        name="admin-verification-decision",
    ),
    path(
        "verification/<uuid:pk>/documents/<uuid:document_id>/",
        verification.AdminVerificationDocument.as_view(),
        name="admin-verification-document",
    ),
    path("reports/", moderation.AdminReportList.as_view(), name="admin-reports"),
    path("reports/<uuid:pk>/", moderation.AdminReportDetail.as_view(), name="admin-report"),
    path("reports/<uuid:pk>/take/", moderation.AdminReportTake.as_view(), name="admin-report-take"),
    path("reports/<uuid:pk>/close/", moderation.AdminReportClose.as_view(), name="admin-report-close"),
    path("moderation/actions/", moderation.AdminModerationActions.as_view(), name="admin-moderation-actions"),
    path(
        "moderation/actions/<uuid:pk>/lift/",
        moderation.AdminModerationActionLift.as_view(),
        name="admin-moderation-action-lift",
    ),
    path("appeals/", moderation.AdminAppealList.as_view(), name="admin-appeals"),
    path("appeals/<uuid:pk>/", moderation.AdminAppealDetail.as_view(), name="admin-appeal"),
    path(
        "appeals/<uuid:pk>/decision/", moderation.AdminAppealDecision.as_view(), name="admin-appeal-decision"
    ),
    path("support/", support.AdminSupportList.as_view(), name="admin-support"),
    path("support/<uuid:pk>/", support.AdminSupportDetail.as_view(), name="admin-support-case"),
    path("support/<uuid:pk>/update/", support.AdminSupportUpdate.as_view(), name="admin-support-update"),
    path("support/<uuid:pk>/messages/", support.AdminSupportMessage.as_view(), name="admin-support-messages"),
    path(
        "notifications/templates/",
        notifications.AdminNotificationTemplates.as_view(),
        name="admin-notification-templates",
    ),
    path(
        "notifications/templates/<str:key>/",
        notifications.AdminNotificationTemplate.as_view(),
        name="admin-notification-template",
    ),
    path("announcements/", notifications.AdminAnnouncements.as_view(), name="admin-announcements"),
    path(
        "announcements/preview/",
        notifications.AdminAnnouncementPreview.as_view(),
        name="admin-announcement-preview",
    ),
    path(
        "announcements/<uuid:announcement_id>/cancel/",
        notifications.AdminAnnouncementCancel.as_view(),
        name="admin-announcement-cancel",
    ),
    path(
        "notifications/stats/",
        notifications.AdminNotificationStats.as_view(),
        name="admin-notification-stats",
    ),
    path(
        "notifications/providers/",
        notifications.AdminNotificationProviders.as_view(),
        name="admin-notification-providers",
    ),
]
