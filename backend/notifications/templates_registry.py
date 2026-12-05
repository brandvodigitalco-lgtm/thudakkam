"""Built-in notification texts (EN/ML via gettext). Admins can override any key through
TranslationString(namespace='notifications'); overrides win over these defaults."""

from django.utils.translation import gettext_lazy as _

TEMPLATES = {
    "otp.sms": _(
        "{code} is your THUDAKKAM verification code. It expires in {minutes} minutes. Do not share it with anyone."
    ),
    "welcome.title": _("Welcome to THUDAKKAM"),
    "welcome.body": _("Your account is ready. A New Beginning. A Perfect Companion."),
    "security.new_login.title": _("New sign-in to your account"),
    "security.new_login.body": _(
        "Your THUDAKKAM account was signed in on {device}. If this wasn't you, sign out all sessions now."
    ),
    "security.password_changed.title": _("Password updated"),
    "security.password_changed.body": _("The password on your THUDAKKAM account was changed."),
    "security.email_changed.title": _("Email address updated"),
    "security.email_changed.body": _("The email address on your THUDAKKAM account was changed."),
    "account.suspended.title": _("Account suspended"),
    "account.suspended.body": _("Your THUDAKKAM account has been suspended. Contact support for help."),
    "account.reactivated.title": _("Account reactivated"),
    "account.reactivated.body": _("Your THUDAKKAM account is active again."),
    # Candidate profiles (Phase 2 minimum)
    "profile.approve.title": _("Your profile is approved"),
    "profile.approve.body": _("Your THUDAKKAM profile is now visible to eligible members."),
    "profile.request_changes.title": _("Changes needed on your profile"),
    "profile.request_changes.body": _("Our team asked for some changes before your profile can be approved."),
    "profile.reject.title": _("Profile not approved"),
    "profile.reject.body": _("Your profile could not be approved. Open THUDAKKAM to see the reason."),
    # Interests
    "interest.received.title": _("New interest"),
    "interest.received.body": _("{name} is interested in your profile."),
    "interest.accepted.title": _("Interest accepted"),
    "interest.accepted.body": _("{name} accepted your interest. You are now connected."),
    # Parent & guardian system (Phase 3)
    "guardian.invitation.sms": _(
        "{name} invited you to link them as a family member on THUDAKKAM. "
        "Nothing is shared until you sign in and choose what they can do: {link}"
    ),
    "guardian.invitation.email_subject": _("{name} invited you to THUDAKKAM"),
    "guardian.invitation.received.title": _("Family member invitation"),
    "guardian.invitation.received.body": _(
        "{name} asked to help with your THUDAKKAM profile. Review the request; nothing is shared unless you approve."
    ),
    "guardian.invitation.accepted.title": _("Invitation accepted"),
    "guardian.invitation.accepted.body": _(
        "{name} accepted your invitation. You can help with the tasks they allow."
    ),
    "guardian.invitation.declined.title": _("Invitation declined"),
    "guardian.invitation.declined.body": _("Your family invitation was declined."),
    "guardian.permissions.changed.title": _("Permissions updated"),
    "guardian.permissions.changed.body": _("{name} changed what you can help with."),
    "guardian.link.ended.title": _("Family link ended"),
    "guardian.link.ended.body": _("The family link with {name} has ended."),
    "guardian.profile.edited.title": _("Your profile was edited"),
    "guardian.profile.edited.body": _("{name} updated details on your profile. Review the change history."),
    "guardian.preferences.edited.title": _("Your partner preferences were edited"),
    "guardian.preferences.edited.body": _(
        "{name} updated your partner preferences. Review the change history."
    ),
    "guardian.photo.added.title": _("Photo added"),
    "guardian.photo.added.body": _(
        "{name} added a photo to your profile. It will be reviewed before others see it."
    ),
    "guardian.suggestion.created.title": _("Suggested profile changes"),
    "guardian.suggestion.created.body": _("{name} suggested changes to your profile. Accept or reject them."),
    "guardian.suggestion.decided.title": _("Suggestion reviewed"),
    "guardian.suggestion.accepted.body": _("{name} accepted your suggested changes."),
    "guardian.suggestion.rejected.body": _("{name} did not accept your suggested changes."),
    "guardian.match.suggested.title": _("A family member suggested a match"),
    "guardian.match.suggested.body": _(
        "{name} suggested a profile for you. You decide whether to send interest."
    ),
    "guardian.match.decided.title": _("Match suggestion reviewed"),
    "guardian.match.approved.body": _("{name} sent interest to a profile you suggested."),
    "guardian.match.dismissed.body": _("{name} decided not to pursue a profile you suggested."),
    "guardian.interest.prepared.title": _("Interest waiting for your approval"),
    "guardian.interest.prepared.body": _(
        "{name} prepared an interest for you. It is sent only if you approve it."
    ),
    "guardian.family.note.title": _("New family note"),
    "guardian.family.note.body": _("{name} added a family coordination note."),
    # Marriage broker system (Phase 4)
    "broker.invitation.sms": _(
        "{name}, a marriage broker, invited you to work with them on THUDAKKAM. Nothing is shared until you sign in and choose what they can do: {link}"
    ),
    "broker.invitation.email_subject": _("{name} invited you to THUDAKKAM"),
    "broker.invitation.received.title": _("Broker invitation"),
    "broker.invitation.received.body": _(
        "{name} asked to help you find a match. Review the request; nothing is shared unless you approve."
    ),
    "broker.invitation.accepted.title": _("Invitation accepted"),
    "broker.invitation.accepted.body": _(
        "{name} accepted your invitation. You can help with the tasks they allow."
    ),
    "broker.invitation.declined.title": _("Invitation declined"),
    "broker.invitation.declined.body": _("{name} declined your invitation."),
    "broker.permissions.changed.title": _("Permissions updated"),
    "broker.permissions.changed.body": _("{name} changed what you can help with."),
    "broker.link.ended.title": _("Broker link ended"),
    "broker.link.ended.body": _("The broker link with {name} has ended."),
    "broker.profile.edited.title": _("Your profile was edited"),
    "broker.profile.edited.body": _(
        "Your broker {name} updated details on your profile. Review the change history."
    ),
    "broker.match.shared.title": _("Your broker suggested a match"),
    "broker.match.shared.body": _("{name} shared a profile with you. You decide whether to send interest."),
    "broker.match.decided.title": _("Match suggestion reviewed"),
    "broker.match.approved.body": _("{name} sent interest to a profile you suggested."),
    "broker.match.dismissed.body": _("{name} decided not to pursue a profile you suggested."),
    "broker.interest.submitted.title": _("Interest sent for you"),
    "broker.interest.submitted.body": _(
        "Your broker {name} sent an interest on your behalf, as you allowed. You can withdraw it."
    ),
    "broker.application.approved.title": _("Broker account approved"),
    "broker.application.approved.body": _("Your broker account is approved. You can now invite clients."),
    "broker.application.rejected.title": _("Broker application not approved"),
    "broker.application.rejected.body": _(
        "Your broker application was not approved. Open THUDAKKAM to see the reason."
    ),
    "broker.account.suspended.title": _("Broker account suspended"),
    "broker.account.suspended.body": _("Your broker features are suspended. Contact support for help."),
    "broker.account.reinstated.title": _("Broker account reinstated"),
    "broker.account.reinstated.body": _("Your broker features are available again."),
    "broker.account.deactivated.title": _("Broker account deactivated"),
    "broker.account.deactivated.body": _(
        "Your broker account was deactivated and your client links have ended."
    ),
}


def render(key: str, language: str, params: dict | None = None) -> str:
    from django.utils import translation

    from core.models import TranslationString

    override = TranslationString.objects.filter(namespace="notifications", key=key).first()
    with translation.override(language):
        text = override.value_for(language) if override else str(TEMPLATES[key])
    try:
        return text.format(**(params or {}))
    except (KeyError, IndexError):
        return text
