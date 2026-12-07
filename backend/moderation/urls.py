from django.urls import path

from moderation import views

urlpatterns = [
    path("reports/", views.MemberReportView.as_view(), name="member-reports"),
    path("account/restrictions/", views.OwnRestrictionsView.as_view(), name="member-restrictions"),
    path("account/appeals/", views.OwnAppealsView.as_view(), name="member-appeals"),
    path("appeal-link/", views.AppealLinkSubmitView.as_view(), name="appeal-link-submit"),
    path("appeal-link/check/", views.AppealLinkCheckView.as_view(), name="appeal-link-check"),
]
