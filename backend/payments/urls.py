"""Mounted at /api/v1/payments/."""

from django.urls import path

from payments.views import PaymentWebhookView

urlpatterns = [
    path("webhooks/<slug:provider>/", PaymentWebhookView.as_view(), name="payment-webhook"),
]
