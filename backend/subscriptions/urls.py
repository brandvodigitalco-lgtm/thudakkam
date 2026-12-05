"""Mounted at /api/v1/billing/."""

from django.urls import path

from subscriptions import billing_api as v

urlpatterns = [
    path("", v.BillingOverviewView.as_view(), name="billing-overview"),
    path("checkout/", v.BillingCheckoutView.as_view(), name="billing-checkout"),
    path("orders/<uuid:order_id>/", v.BillingOrderView.as_view(), name="billing-order"),
    path("orders/<uuid:order_id>/cancel/", v.BillingOrderCancelView.as_view(), name="billing-order-cancel"),
    path("cancel/", v.BillingCancelView.as_view(), name="billing-cancel"),
    path("payments/", v.BillingPaymentsView.as_view(), name="billing-payments"),
    path("subscriptions/", v.BillingSubscriptionsView.as_view(), name="billing-subscriptions"),
    path("invoices/", v.BillingInvoicesView.as_view(), name="billing-invoices"),
    path("invoices/<uuid:invoice_id>/", v.BillingInvoiceView.as_view(), name="billing-invoice"),
    path(
        "invoices/<uuid:invoice_id>/download/",
        v.BillingInvoiceDownloadView.as_view(),
        name="billing-invoice-download",
    ),
]
