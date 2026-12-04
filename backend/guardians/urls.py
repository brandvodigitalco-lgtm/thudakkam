"""Mounted at /api/v1/guardians/."""

from django.urls import path

from guardians import views as v
from notifications.views import NotificationListView

C = "candidates/<uuid:rel_id>/"

urlpatterns = [
    path("me/", v.GuardianMeView.as_view(), name="guardian-me"),
    path("overview/", v.GuardianOverviewView.as_view(), name="guardian-overview"),
    path("invitations/", v.InvitationListView.as_view(), name="guardian-invitations"),
    path("invitations/<uuid:invitation_id>/", v.InvitationDetailView.as_view(), name="guardian-invitation"),
    path(
        "invitations/<uuid:invitation_id>/resend/",
        v.InvitationResendView.as_view(),
        name="guardian-invitation-resend",
    ),
    path(
        "invitations/<uuid:invitation_id>/cancel/",
        v.InvitationCancelView.as_view(),
        name="guardian-invitation-cancel",
    ),
    path("candidates/", v.LinkedCandidateListView.as_view(), name="guardian-candidates"),
    path(C, v.LinkedCandidateDetailView.as_view(), name="guardian-candidate"),
    path(C + "leave/", v.LeaveRelationshipView.as_view(), name="guardian-candidate-leave"),
    path(C + "profile/", v.DelegateProfileView.as_view(), name="guardian-candidate-profile"),
    path(C + "preferences/", v.DelegatePreferencesView.as_view(), name="guardian-candidate-preferences"),
    path(C + "suggestions/", v.DelegateSuggestionListView.as_view(), name="guardian-candidate-suggestions"),
    path(
        C + "suggestions/<uuid:suggestion_id>/withdraw/",
        v.DelegateSuggestionWithdrawView.as_view(),
        name="guardian-candidate-suggestion-withdraw",
    ),
    path(C + "photos/", v.DelegatePhotoListView.as_view(), name="guardian-candidate-photos"),
    path(C + "photos/<uuid:photo_id>/", v.DelegatePhotoDetailView.as_view(), name="guardian-candidate-photo"),
    path(C + "search/", v.DelegateSearchView.as_view(), name="guardian-candidate-search"),
    path(
        C + "profiles/<uuid:profile_id>/",
        v.DelegateMemberProfileView.as_view(),
        name="guardian-candidate-member",
    ),
    path(
        C + "match-suggestions/",
        v.DelegateMatchSuggestionListView.as_view(),
        name="guardian-match-suggestions",
    ),
    path(
        C + "match-suggestions/<uuid:suggestion_id>/withdraw/",
        v.DelegateMatchSuggestionWithdrawView.as_view(),
        name="guardian-match-suggestion-withdraw",
    ),
    path(C + "shortlist/", v.DelegateShortlistView.as_view(), name="guardian-shortlist"),
    path(
        C + "shortlist/<uuid:entry_id>/",
        v.DelegateShortlistEntryView.as_view(),
        name="guardian-shortlist-entry",
    ),
    path(C + "interests/", v.DelegateInterestView.as_view(), name="guardian-interests"),
    path(C + "family-notes/", v.DelegateFamilyNoteView.as_view(), name="guardian-family-notes"),
    path(
        "notifications/",
        NotificationListView.as_view(permission_classes=[v.IsGuardian], type_prefix="guardian."),
        name="guardian-notifications",
    ),
]
