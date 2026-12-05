from django.urls import path

from authentication import views

urlpatterns = [
    path("auth/config/", views.AuthConfigView.as_view(), name="auth-config"),
    path("auth/send-otp/", views.SendOTPView.as_view(), name="auth-send-otp"),
    path("auth/verify-otp/", views.VerifyOTPView.as_view(), name="auth-verify-otp"),
    path("auth/register/", views.RegisterView.as_view(), name="auth-register"),
    path("auth/login/", views.LoginView.as_view(), name="auth-login"),
    path("auth/login/verify/", views.LoginVerifyView.as_view(), name="auth-login-verify"),
    path("auth/login/resend/", views.LoginResendView.as_view(), name="auth-login-resend"),
    path("auth/mfa/setup/", views.MFASetupView.as_view(), name="auth-mfa-setup"),
    path("auth/mfa/confirm/", views.MFAConfirmView.as_view(), name="auth-mfa-confirm"),
    path("auth/mfa/verify/", views.MFAVerifyView.as_view(), name="auth-mfa-verify"),
    path("auth/refresh/", views.RefreshView.as_view(), name="auth-refresh"),
    path("auth/logout/", views.LogoutView.as_view(), name="auth-logout"),
    path("auth/logout-all/", views.LogoutAllView.as_view(), name="auth-logout-all"),
    path("auth/me/", views.MeView.as_view(), name="auth-me"),
    path("auth/sessions/", views.SessionListView.as_view(), name="auth-sessions"),
    path("auth/sessions/<uuid:session_id>/", views.SessionRevokeView.as_view(), name="auth-session-revoke"),
    path("auth/password/", views.PasswordView.as_view(), name="auth-password"),
    path(
        "auth/password/reset/request/",
        views.PasswordResetRequestView.as_view(),
        name="auth-password-reset-request",
    ),
    path("auth/password/reset/", views.PasswordResetView.as_view(), name="auth-password-reset"),
    path("auth/email/change/", views.EmailChangeView.as_view(), name="auth-email-change"),
    path("account/export/", views.DataExportView.as_view(), name="account-export"),
    path(
        "account/deletion-request/",
        views.AccountDeletionRequestView.as_view(),
        name="account-deletion-request",
    ),
    path("devices/", views.DeviceTokenView.as_view(), name="devices"),
    path("devices/<uuid:device_id>/", views.DeviceTokenDeleteView.as_view(), name="device-delete"),
]
