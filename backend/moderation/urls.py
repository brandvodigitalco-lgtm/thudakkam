from django.urls import path

from moderation import views

urlpatterns = [path("reports/", views.MemberReportView.as_view(), name="member-reports")]
