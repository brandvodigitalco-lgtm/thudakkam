from django.urls import path

from moderation import views

urlpatterns = [
    path("reports/", views.MemberReportView.as_view(), name="member-reports"),
    path("account/restrictions/", views.OwnRestrictionsView.as_view(), name="member-restrictions"),
    path("account/appeals/", views.OwnAppealsView.as_view(), name="member-appeals"),
]
