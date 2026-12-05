from django.urls import path

from messaging import views

urlpatterns = [
    path("candidate/conversations/", views.ConversationListView.as_view(), name="conversations"),
    path(
        "candidate/conversations/<uuid:conversation_id>/",
        views.ConversationDetailView.as_view(),
        name="conversation",
    ),
    path(
        "candidate/conversations/<uuid:conversation_id>/messages/",
        views.MessageListView.as_view(),
        name="conversation-messages",
    ),
    path(
        "candidate/conversations/<uuid:conversation_id>/read/",
        views.ConversationReadView.as_view(),
        name="conversation-read",
    ),
    path(
        "candidate/conversations/<uuid:conversation_id>/report/",
        views.ConversationReportView.as_view(),
        name="conversation-report",
    ),
    path(
        "candidate/conversations/<uuid:conversation_id>/block/",
        views.ConversationBlockView.as_view(),
        name="conversation-block",
    ),
]
