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
    # Identity verification (Phase 5)
    "verification.approve.title": _("Your identity is verified"),
    "verification.approve.body": _("Thank you. Our team has verified your identity document."),
    "verification.reject.title": _("Identity verification not approved"),
    "verification.reject.body": _("We could not verify your identity. Open THUDAKKAM to see the reason."),
    "verification.request_resubmission.title": _("Please upload your document again"),
    "verification.request_resubmission.body": _(
        "We need a clearer copy of your identity document. Open THUDAKKAM to see what to change."
    ),
    # Reports and moderation (Phase 5) — never names the reporter or the other member
    "report.received.title": _("We received your report"),
    "report.received.body": _(
        "Thank you. Our team will review it. We do not tell the other member who reported them."
    ),
    "report.closed.title": _("Your report has been reviewed"),
    "report.closed.body": _(
        "Our team has reviewed your report and taken any action needed. Thank you for helping."
    ),
    "moderation.warning.title": _("A warning on your account"),
    "moderation.warning.body": _(
        "Our team found that your account broke the community guidelines. Repeated problems can lead to suspension."
    ),
    "moderation.restrict_interests.title": _("Sending interests is paused"),
    "moderation.restrict_interests.body": _(
        "After a review, sending interests has been paused on your account. Contact support if you need help."
    ),
    "moderation.hide_from_discovery.title": _("Your profile is hidden from search"),
    "moderation.hide_from_discovery.body": _(
        "After a review, your profile is not shown in search for now. Contact support if you need help."
    ),
    "moderation.temporary_suspension.title": _("Account suspended for a time"),
    "moderation.temporary_suspension.body": _(
        "After a review, your account is suspended until {date}. Contact support if you need help."
    ),
    "account.deactivated.title": _("Account deactivated"),
    "account.deactivated.body": _("Your THUDAKKAM account has been deactivated. Contact support for help."),
    "account.recovery.title": _("Account recovery started"),
    "account.recovery.body": _(
        "Our support team started account recovery. You have been signed out. Use the codes we sent to your "
        'mobile and email on the "Forgot your password?" page to choose a new password.'
    ),
    "account.deletion_declined.title": _("Account deletion request"),
    "account.deletion_declined.body": _(
        "We could not complete your deletion request yet. Open THUDAKKAM to see why."
    ),
    # Support cases (Phase 5)
    "support.received.title": _("Support request received"),
    "support.received.body": _('We received your request "{subject}". Our team will reply soon.'),
    "support.reply.title": _("New reply from support"),
    "support.reply.body": _('Support replied to your request "{subject}".'),
    "support.status.title": _("Support request updated"),
    "support.status.open.body": _('Your request "{subject}" is open again.'),
    "support.status.in_progress.body": _('Our team is working on your request "{subject}".'),
    "support.status.waiting_on_user.body": _(
        'Support needs more information about "{subject}". Please reply.'
    ),
    "support.status.resolved.body": _('Your request "{subject}" has been resolved.'),
    "support.status.closed.body": _('Your request "{subject}" has been closed.'),
    # Platform announcements (Phase 5): the admin writes both languages.
    "announcement.title": _("{title}"),
    "announcement.body": _("{body}"),
    # Interests
    "interest.received.title": _("New interest"),
    "interest.received.body": _("{name} is interested in your profile."),
    "interest.accepted.title": _("Interest accepted"),
    "interest.accepted.body": _(
        "{name} accepted your interest. You are now connected and can send each other messages."
    ),
    # Phase 7: the receiver's reason is never shared.
    "interest.declined.title": _("Interest not accepted"),
    "interest.declined.body": _("{name} did not accept your interest this time."),
    "moderation.appeal_upheld.title": _("Appeal decided"),
    "moderation.appeal_upheld.body": _("We reviewed your appeal and the original decision stands."),
    "moderation.appeal_overturned.title": _("Appeal accepted"),
    "moderation.appeal_overturned.body": _("We reviewed your appeal and reversed the original decision."),
    "moderation.appeal_link.title": _("You can appeal this decision"),
    "moderation.appeal_link.body": _(
        "If you think this suspension is a mistake, you can appeal within {days} days at {url}"
    ),
    "interest.connection_ended.title": _("Connection ended"),
    "interest.connection_ended.body": _("{name} ended your connection. The conversation is closed."),
    # Messaging (Phase 7): never the message text, only who sent it.
    "message.received.title": _("New message"),
    "message.received.body": _("{name} sent you a message. Open THUDAKKAM to read it."),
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
    "guardian.match.mutual.title": _("New mutual match"),
    "guardian.match.mutual.body": _(
        "{candidate} has a new mutual match. Conversations stay private between the two members."
    ),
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
    "broker.match.mutual.title": _("Client has a new mutual match"),
    "broker.match.mutual.body": _(
        "{candidate} has a new mutual match. Conversations stay private between the two members."
    ),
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
    # Billing (Phase 6). Plan names are sent in English; amounts as numbers + ISO currency.
    "payment.succeeded.title": _("Payment received"),
    "payment.succeeded.body": _(
        "Your payment of {currency} {amount} for the {plan} plan was successful. Receipt {number} is ready."
    ),
    "payment.failed.title": _("Payment not completed"),
    "payment.failed.body": _(
        "Your payment for the {plan} plan did not go through. No paid plan was activated. You can try again."
    ),
    "payment.refunded.title": _("Refund processed"),
    "payment.refunded.body": _(
        "A refund of {currency} {refund_amount} for the {plan} plan has been processed."
    ),
    "subscription.scheduled.title": _("Plan change scheduled"),
    "subscription.scheduled.body": _("Your {plan} plan starts on {date}, when your current plan ends."),
    "subscription.expiring.title": _("Your plan ends soon"),
    "subscription.expiring.body": _(
        "Your {plan} plan ends on {date}. Plans do not renew automatically. Renew to keep its features."
    ),
    "subscription.past_due.title": _("Your plan period has ended"),
    "subscription.past_due.body": _(
        "Your {plan} plan period has ended. Renew by {date} to keep its features."
    ),
    "subscription.ended.title": _("Your plan has ended"),
    "subscription.ended.body": _("Your {plan} plan has ended. The free plan applies now."),
    "subscription.adjusted.title": _("Your plan was updated"),
    "subscription.adjusted.body": _("Our team updated your {plan} plan. Open THUDAKKAM to see the details."),
}


_NOT_LOADED = object()


def load_overrides(keys) -> dict:
    """Admin overrides for many keys in one query (lists pass the result to `render`)."""
    from core.models import TranslationString

    return {t.key: t for t in TranslationString.objects.filter(namespace="notifications", key__in=set(keys))}


def render(key: str, language: str, params: dict | None = None, overrides=_NOT_LOADED) -> str:
    from django.utils import translation

    from core.models import TranslationString

    if overrides is _NOT_LOADED:
        override = TranslationString.objects.filter(namespace="notifications", key=key).first()
    else:
        override = overrides.get(key)
    with translation.override(language):
        text = override.value_for(language) if override else str(TEMPLATES[key])
    params = dict(params or {})
    # Per-language parameters (used by announcements): {"_en": {...}, "_ml": {...}}.
    params.update(params.pop(f"_{language[:2]}", None) or {})
    params.pop("_en", None)
    params.pop("_ml", None)
    try:
        return text.format(**params)
    except (KeyError, IndexError):
        return text
