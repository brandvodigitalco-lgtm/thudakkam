from django.urls import path

from support import views

urlpatterns = [
    path("support/cases/", views.MemberCaseList.as_view(), name="support-cases"),
    path("support/cases/<uuid:pk>/", views.MemberCaseDetail.as_view(), name="support-case"),
    path(
        "support/cases/<uuid:pk>/messages/", views.MemberCaseMessages.as_view(), name="support-case-messages"
    ),
    path("support/cases/<uuid:pk>/close/", views.MemberCaseClose.as_view(), name="support-case-close"),
]
