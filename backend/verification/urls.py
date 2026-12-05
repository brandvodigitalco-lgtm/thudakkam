from django.urls import path

from verification import views

urlpatterns = [
    path("candidate/verification/", views.CandidateVerificationView.as_view(), name="candidate-verification"),
    path(
        "candidate/verification/<uuid:case_id>/withdraw/",
        views.CandidateVerificationWithdrawView.as_view(),
        name="candidate-verification-withdraw",
    ),
]
