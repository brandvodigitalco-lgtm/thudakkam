from django.urls import path

from candidates import views
from guardians import candidate_views as family
from matchmaking import views as mm

urlpatterns = [
    # Own profile
    path("candidate/profile/", views.ProfileView.as_view(), name="candidate-profile"),
    path("candidate/profile/submit/", views.ProfileSubmitView.as_view(), name="candidate-profile-submit"),
    path("candidate/profile/history/", views.ProfileHistoryView.as_view(), name="candidate-profile-history"),
    path("candidate/preferences/", views.PreferencesView.as_view(), name="candidate-preferences"),
    path("candidate/privacy/", views.PrivacyView.as_view(), name="candidate-privacy"),
    path("candidate/photos/", views.PhotoListView.as_view(), name="candidate-photos"),
    path("candidate/photos/<uuid:photo_id>/", views.PhotoDetailView.as_view(), name="candidate-photo"),
    path(
        "candidate/photos/<uuid:photo_id>/primary/",
        views.PhotoPrimaryView.as_view(),
        name="candidate-photo-primary",
    ),
    # Discovery, interests, connections, shortlist, blocks
    path("candidate/search/", mm.SearchView.as_view(), name="candidate-search"),
    path(
        "candidate/profiles/<uuid:profile_id>/",
        mm.MemberProfileView.as_view(),
        name="candidate-member-profile",
    ),
    path("candidate/interests/", mm.InterestListView.as_view(), name="candidate-interests"),
    path(
        "candidate/interests/<uuid:interest_id>/<str:action>/",
        mm.InterestActionView.as_view(),
        name="candidate-interest-action",
    ),
    path("candidate/connections/", mm.ConnectionListView.as_view(), name="candidate-connections"),
    path("candidate/shortlist/", mm.ShortlistView.as_view(), name="candidate-shortlist"),
    path(
        "candidate/shortlist/<uuid:entry_id>/",
        mm.ShortlistEntryView.as_view(),
        name="candidate-shortlist-entry",
    ),
    path("candidate/blocks/", mm.BlockView.as_view(), name="candidate-blocks"),
    # Family & consent
    path(
        "candidate/family/invitations/",
        family.CandidateInvitationListView.as_view(),
        name="family-invitations",
    ),
    path(
        "candidate/family/invitations/resolve/",
        family.CandidateInvitationResolveView.as_view(),
        name="family-invitation-resolve",
    ),
    path(
        "candidate/family/invitations/<uuid:invitation_id>/<str:decision>/",
        family.CandidateInvitationDecisionView.as_view(),
        name="family-invitation-decision",
    ),
    path("candidate/family/guardians/", family.CandidateGuardianListView.as_view(), name="family-guardians"),
    path(
        "candidate/family/guardians/<uuid:rel_id>/",
        family.CandidateGuardianDetailView.as_view(),
        name="family-guardian",
    ),
    path(
        "candidate/family/guardians/<uuid:rel_id>/permissions/",
        family.CandidateGuardianPermissionsView.as_view(),
        name="family-guardian-permissions",
    ),
    path(
        "candidate/family/guardians/<uuid:rel_id>/permissions/<str:scope>/",
        family.CandidateGuardianScopeRevokeView.as_view(),
        name="family-guardian-scope",
    ),
    path(
        "candidate/family/guardians/<uuid:rel_id>/revoke/",
        family.CandidateGuardianRevokeView.as_view(),
        name="family-guardian-revoke",
    ),
    path(
        "candidate/family/activity/", family.CandidateGuardianActivityView.as_view(), name="family-activity"
    ),
    path(
        "candidate/family/suggestions/",
        family.CandidateChangeSuggestionListView.as_view(),
        name="family-suggestions",
    ),
    path(
        "candidate/family/suggestions/<uuid:suggestion_id>/<str:decision>/",
        family.CandidateChangeSuggestionDecisionView.as_view(),
        name="family-suggestion-decision",
    ),
    path(
        "candidate/family/match-suggestions/",
        family.CandidateMatchSuggestionListView.as_view(),
        name="family-match-suggestions",
    ),
    path(
        "candidate/family/match-suggestions/<uuid:suggestion_id>/<str:decision>/",
        family.CandidateMatchSuggestionDecisionView.as_view(),
        name="family-match-suggestion-decision",
    ),
    path("candidate/family/notes/", family.CandidateFamilyNoteView.as_view(), name="family-notes"),
    # Shared, authorisation-checked photo access
    path("photos/<uuid:photo_id>/", views.PhotoFileView.as_view(), name="photo-file"),
]
