from django.urls import path

from brokers import candidate_views as brokers
from candidates import views
from guardians import candidate_views as family
from matchmaking import views as mm

urlpatterns = [
    # Own profile
    path("candidate/profile/", views.ProfileView.as_view(), name="candidate-profile"),
    path("candidate/profile/submit/", views.ProfileSubmitView.as_view(), name="candidate-profile-submit"),
    path("candidate/profile/history/", views.ProfileHistoryView.as_view(), name="candidate-profile-history"),
    path(
        "candidate/profile/<str:action>/",
        views.ProfilePauseView.as_view(),
        name="candidate-profile-pause",
    ),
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
    path("candidate/recommendations/", mm.RecommendationsView.as_view(), name="candidate-recommendations"),
    path("candidate/recently-viewed/", mm.RecentlyViewedView.as_view(), name="candidate-recently-viewed"),
    path("candidate/compare/", mm.CompareView.as_view(), name="candidate-compare"),
    path("candidate/interests/", mm.InterestListView.as_view(), name="candidate-interests"),
    path(
        "candidate/interests/<uuid:interest_id>/<str:action>/",
        mm.InterestActionView.as_view(),
        name="candidate-interest-action",
    ),
    path("candidate/connections/", mm.ConnectionListView.as_view(), name="candidate-connections"),
    path(
        "candidate/connections/<uuid:connection_id>/end/",
        mm.ConnectionEndView.as_view(),
        name="candidate-connection-end",
    ),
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
    # Brokers (Phase 4): the candidate's side of every broker link
    path(
        "candidate/brokers/invitations/",
        brokers.CandidateBrokerInvitationListView.as_view(),
        name="broker-invitations-candidate",
    ),
    path(
        "candidate/brokers/invitations/resolve/",
        brokers.CandidateBrokerInvitationResolveView.as_view(),
        name="broker-invitation-resolve",
    ),
    path(
        "candidate/brokers/invitations/<uuid:invitation_id>/<str:decision>/",
        brokers.CandidateBrokerInvitationDecisionView.as_view(),
        name="broker-invitation-decision",
    ),
    path("candidate/brokers/", brokers.CandidateBrokerListView.as_view(), name="candidate-brokers"),
    path(
        "candidate/brokers/activity/",
        brokers.CandidateBrokerActivityView.as_view(),
        name="candidate-broker-activity",
    ),
    path(
        "candidate/brokers/suggestions/",
        brokers.CandidateBrokerSuggestionListView.as_view(),
        name="candidate-broker-suggestions",
    ),
    path(
        "candidate/brokers/suggestions/<uuid:suggestion_id>/<str:decision>/",
        brokers.CandidateBrokerSuggestionDecisionView.as_view(),
        name="candidate-broker-suggestion-decision",
    ),
    path(
        "candidate/brokers/report/<uuid:broker_id>/",
        brokers.CandidateBrokerReportView.as_view(),
        name="candidate-broker-report",
    ),
    path(
        "candidate/brokers/<uuid:client_id>/permissions/",
        brokers.CandidateBrokerPermissionsView.as_view(),
        name="candidate-broker-permissions",
    ),
    path(
        "candidate/brokers/<uuid:client_id>/permissions/<str:scope>/",
        brokers.CandidateBrokerScopeRevokeView.as_view(),
        name="candidate-broker-scope",
    ),
    path(
        "candidate/brokers/<uuid:client_id>/revoke/",
        brokers.CandidateBrokerRevokeView.as_view(),
        name="candidate-broker-revoke",
    ),
]
