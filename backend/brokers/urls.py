"""Mounted at /api/v1/brokers/."""

from django.urls import path

from brokers import views as v
from notifications.views import NotificationListView

C = "clients/<uuid:client_id>/"

urlpatterns = [
    path("me/", v.BrokerMeView.as_view(), name="broker-me"),
    path("me/submit/", v.BrokerSubmitView.as_view(), name="broker-submit"),
    path("overview/", v.BrokerOverviewView.as_view(), name="broker-overview"),
    path("subscription/", v.BrokerSubscriptionView.as_view(), name="broker-subscription"),
    path("subscription/checkout/", v.BrokerCheckoutView.as_view(), name="broker-checkout"),
    path("subscription/cancel/", v.BrokerCancelView.as_view(), name="broker-cancel"),
    path("subscription/orders/<uuid:order_id>/", v.BrokerOrderView.as_view(), name="broker-order"),
    path("invitations/", v.InvitationListView.as_view(), name="broker-invitations"),
    path(
        "invitations/<uuid:invitation_id>/resend/",
        v.InvitationResendView.as_view(),
        name="broker-invitation-resend",
    ),
    path(
        "invitations/<uuid:invitation_id>/revoke/",
        v.InvitationRevokeView.as_view(),
        name="broker-invitation-revoke",
    ),
    path("clients/", v.ClientListView.as_view(), name="broker-clients"),
    path(C, v.ClientDetailView.as_view(), name="broker-client"),
    path(C + "end/", v.ClientEndView.as_view(), name="broker-client-end"),
    path(C + "profile/", v.ClientProfileView.as_view(), name="broker-client-profile"),
    path(C + "search/", v.ClientSearchView.as_view(), name="broker-client-search"),
    path(C + "profiles/<uuid:profile_id>/", v.ClientMemberView.as_view(), name="broker-client-member"),
    path(C + "suggestions/", v.ClientSuggestionListView.as_view(), name="broker-client-suggestions"),
    path(
        C + "suggestions/<uuid:suggestion_id>/share/",
        v.ClientSuggestionShareView.as_view(),
        name="broker-client-suggestion-share",
    ),
    path(
        C + "suggestions/<uuid:suggestion_id>/remove/",
        v.ClientSuggestionRemoveView.as_view(),
        name="broker-client-suggestion-remove",
    ),
    path(C + "interests/", v.ClientInterestView.as_view(), name="broker-client-interests"),
    path(
        "notifications/",
        NotificationListView.as_view(permission_classes=[v.IsBroker], type_prefix="broker."),
        name="broker-notifications",
    ),
]
