/**
 * Notification texts (same keys and English text as backend/notifications/templates_registry.py;
 * Malayalam comes from the .po catalogue). Admins can override any key through translation_strings
 * (namespace "notifications"); overrides win over these defaults.
 */
import { translate, type Language } from "../core/i18n.js";
import { query, pool, type Db } from "../db/pool.js";

export const TEMPLATES: Record<string, string> = {
  "otp.sms": "{code} is your THUDAKKAM verification code. It expires in {minutes} minutes. Do not share it with anyone.",
  "welcome.title": "Welcome to THUDAKKAM",
  "welcome.body": "Your account is ready. A New Beginning. A Perfect Companion.",
  "security.new_login.title": "New sign-in to your account",
  "security.new_login.body": "Your THUDAKKAM account was signed in on {device}. If this wasn't you, sign out all sessions now.",
  "security.password_changed.title": "Password updated",
  "security.password_changed.body": "The password on your THUDAKKAM account was changed.",
  "security.email_changed.title": "Email address updated",
  "security.email_changed.body": "The email address on your THUDAKKAM account was changed.",
  "account.suspended.title": "Account suspended",
  "account.suspended.body": "Your THUDAKKAM account has been suspended. Contact support for help.",
  "account.reactivated.title": "Account reactivated",
  "account.reactivated.body": "Your THUDAKKAM account is active again.",
  "profile.approve.title": "Your profile is approved",
  "profile.approve.body": "Your THUDAKKAM profile is now visible to eligible members.",
  "profile.request_changes.title": "Changes needed on your profile",
  "profile.request_changes.body": "Our team asked for some changes before your profile can be approved.",
  "profile.reject.title": "Profile not approved",
  "profile.reject.body": "Your profile could not be approved. Open THUDAKKAM to see the reason.",
  "verification.approve.title": "Your identity is verified",
  "verification.approve.body": "Thank you. Our team has verified your identity document.",
  "verification.reject.title": "Identity verification not approved",
  "verification.reject.body": "We could not verify your identity. Open THUDAKKAM to see the reason.",
  "verification.request_resubmission.title": "Please upload your document again",
  "verification.request_resubmission.body": "We need a clearer copy of your identity document. Open THUDAKKAM to see what to change.",
  "report.received.title": "We received your report",
  "report.received.body": "Thank you. Our team will review it. We do not tell the other member who reported them.",
  "report.closed.title": "Your report has been reviewed",
  "report.closed.body": "Our team has reviewed your report and taken any action needed. Thank you for helping.",
  "moderation.warning.title": "A warning on your account",
  "moderation.warning.body": "Our team found that your account broke the community guidelines. Repeated problems can lead to suspension.",
  "moderation.restrict_interests.title": "Sending interests is paused",
  "moderation.restrict_interests.body": "After a review, sending interests has been paused on your account. Contact support if you need help.",
  "moderation.hide_from_discovery.title": "Your profile is hidden from search",
  "moderation.hide_from_discovery.body": "After a review, your profile is not shown in search for now. Contact support if you need help.",
  "moderation.temporary_suspension.title": "Account suspended for a time",
  "moderation.temporary_suspension.body": "After a review, your account is suspended until {date}. Contact support if you need help.",
  "account.deactivated.title": "Account deactivated",
  "account.deactivated.body": "Your THUDAKKAM account has been deactivated. Contact support for help.",
  "account.recovery.title": "Account recovery started",
  "account.recovery.body": "Our support team started account recovery. You have been signed out. Use the codes we sent to your mobile and email on the \"Forgot your password?\" page to choose a new password.",
  "account.deletion_declined.title": "Account deletion request",
  "account.deletion_declined.body": "We could not complete your deletion request yet. Open THUDAKKAM to see why.",
  "account.success_story_approved.title": "Your story is published",
  "account.success_story_approved.body": "Thank you for sharing your story. It is now on the Thudakkam website.",
  "account.success_story_rejected.title": "About your story",
  "account.success_story_rejected.body": "We could not publish your story. Open Thudakkam to see why.",
  "support.received.title": "Support request received",
  "support.received.body": "We received your request \"{subject}\". Our team will reply soon.",
  "support.reply.title": "New reply from support",
  "support.reply.body": "Support replied to your request \"{subject}\".",
  "support.status.title": "Support request updated",
  "support.status.open.body": "Your request \"{subject}\" is open again.",
  "support.status.in_progress.body": "Our team is working on your request \"{subject}\".",
  "support.status.waiting_on_user.body": "Support needs more information about \"{subject}\". Please reply.",
  "support.status.resolved.body": "Your request \"{subject}\" has been resolved.",
  "support.status.closed.body": "Your request \"{subject}\" has been closed.",
  "announcement.title": "{title}",
  "announcement.body": "{body}",
  "photo_request.received.title": "Someone asked to see your photos",
  "photo_request.received.body": "{name} asked to see your photos. You decide: open Privacy to share them or say no.",
  "photo_request.approved.title": "Photos shared with you",
  "photo_request.approved.body": "{name} shared their photos with you.",
  "saved_search.matches.title": "New profiles for your saved search",
  "saved_search.matches.body": "There are new profiles for your saved search \"{name}\" ({count}).",
  "interest.received.title": "New interest",
  "interest.received.body": "{name} is interested in your profile.",
  "interest.accepted.title": "Interest accepted",
  "interest.accepted.body": "{name} accepted your interest. You are now connected and can send each other messages.",
  "interest.declined.title": "Interest not accepted",
  "interest.declined.body": "{name} did not accept your interest this time.",
  "moderation.appeal_upheld.title": "Appeal decided",
  "moderation.appeal_upheld.body": "We reviewed your appeal and the original decision stands.",
  "moderation.appeal_overturned.title": "Appeal accepted",
  "moderation.appeal_overturned.body": "We reviewed your appeal and reversed the original decision.",
  "moderation.appeal_link.title": "You can appeal this decision",
  "moderation.appeal_link.body": "If you think this suspension is a mistake, you can appeal within {days} days at {url}",
  "interest.connection_ended.title": "Connection ended",
  "interest.connection_ended.body": "{name} ended your connection. The conversation is closed.",
  "message.received.title": "New message",
  "message.received.body": "{name} sent you a message. Open THUDAKKAM to read it.",
  "guardian.invitation.sms": "{name} invited you to link them as a family member on THUDAKKAM. Nothing is shared until you sign in and choose what they can do: {link}",
  "guardian.invitation.email_subject": "{name} invited you to THUDAKKAM",
  "guardian.invitation.received.title": "Family member invitation",
  "guardian.invitation.received.body": "{name} asked to help with your THUDAKKAM profile. Review the request; nothing is shared unless you approve.",
  "guardian.invitation.accepted.title": "Invitation accepted",
  "guardian.invitation.accepted.body": "{name} accepted your invitation. You can help with the tasks they allow.",
  "guardian.invitation.declined.title": "Invitation declined",
  "guardian.invitation.declined.body": "Your family invitation was declined.",
  "guardian.permissions.changed.title": "Permissions updated",
  "guardian.permissions.changed.body": "{name} changed what you can help with.",
  "guardian.link.ended.title": "Family link ended",
  "guardian.link.ended.body": "The family link with {name} has ended.",
  "guardian.profile.edited.title": "Your profile was edited",
  "guardian.profile.edited.body": "{name} updated details on your profile. Review the change history.",
  "guardian.preferences.edited.title": "Your partner preferences were edited",
  "guardian.preferences.edited.body": "{name} updated your partner preferences. Review the change history.",
  "guardian.photo.added.title": "Photo added",
  "guardian.photo.added.body": "{name} added a photo to your profile. It will be reviewed before others see it.",
  "guardian.suggestion.created.title": "Suggested profile changes",
  "guardian.suggestion.created.body": "{name} suggested changes to your profile. Accept or reject them.",
  "guardian.suggestion.decided.title": "Suggestion reviewed",
  "guardian.suggestion.accepted.body": "{name} accepted your suggested changes.",
  "guardian.suggestion.rejected.body": "{name} did not accept your suggested changes.",
  "guardian.match.suggested.title": "A family member suggested a match",
  "guardian.match.suggested.body": "{name} suggested a profile for you. You decide whether to send interest.",
  "guardian.match.decided.title": "Match suggestion reviewed",
  "guardian.match.approved.body": "{name} sent interest to a profile you suggested.",
  "guardian.match.dismissed.body": "{name} decided not to pursue a profile you suggested.",
  "guardian.match.mutual.title": "New mutual match",
  "guardian.match.mutual.body": "{candidate} has a new mutual match. Conversations stay private between the two members.",
  "guardian.interest.prepared.title": "Interest waiting for your approval",
  "guardian.interest.prepared.body": "{name} prepared an interest for you. It is sent only if you approve it.",
  "guardian.family.note.title": "New family note",
  "guardian.family.note.body": "{name} added a family coordination note.",
  "broker.invitation.sms": "{name}, a marriage broker, invited you to work with them on THUDAKKAM. Nothing is shared until you sign in and choose what they can do: {link}",
  "broker.invitation.email_subject": "{name} invited you to THUDAKKAM",
  "broker.invitation.received.title": "Broker invitation",
  "broker.invitation.received.body": "{name} asked to help you find a match. Review the request; nothing is shared unless you approve.",
  "broker.invitation.accepted.title": "Invitation accepted",
  "broker.invitation.accepted.body": "{name} accepted your invitation. You can help with the tasks they allow.",
  "broker.invitation.declined.title": "Invitation declined",
  "broker.invitation.declined.body": "{name} declined your invitation.",
  "broker.permissions.changed.title": "Permissions updated",
  "broker.permissions.changed.body": "{name} changed what you can help with.",
  "broker.link.ended.title": "Broker link ended",
  "broker.link.ended.body": "The broker link with {name} has ended.",
  "broker.profile.edited.title": "Your profile was edited",
  "broker.profile.edited.body": "Your broker {name} updated details on your profile. Review the change history.",
  "broker.match.shared.title": "Your broker suggested a match",
  "broker.match.shared.body": "{name} shared a profile with you. You decide whether to send interest.",
  "broker.match.decided.title": "Match suggestion reviewed",
  "broker.match.approved.body": "{name} sent interest to a profile you suggested.",
  "broker.match.dismissed.body": "{name} decided not to pursue a profile you suggested.",
  "broker.match.mutual.title": "Client has a new mutual match",
  "broker.match.mutual.body": "{candidate} has a new mutual match. Conversations stay private between the two members.",
  "broker.interest.submitted.title": "Interest sent for you",
  "broker.interest.submitted.body": "Your broker {name} sent an interest on your behalf, as you allowed. You can withdraw it.",
  "broker.application.approved.title": "Broker account approved",
  "broker.application.approved.body": "Your broker account is approved. You can now invite clients.",
  "broker.application.rejected.title": "Broker application not approved",
  "broker.application.rejected.body": "Your broker application was not approved. Open THUDAKKAM to see the reason.",
  "broker.account.suspended.title": "Broker account suspended",
  "broker.account.suspended.body": "Your broker features are suspended. Contact support for help.",
  "broker.account.reinstated.title": "Broker account reinstated",
  "broker.account.reinstated.body": "Your broker features are available again.",
  "broker.account.deactivated.title": "Broker account deactivated",
  "broker.account.deactivated.body": "Your broker account was deactivated and your client links have ended.",
  "payment.succeeded.title": "Payment received",
  "payment.succeeded.body": "Your payment of {currency} {amount} for the {plan} plan was successful. Receipt {number} is ready.",
  "payment.failed.title": "Payment not completed",
  "payment.failed.body": "Your payment for the {plan} plan did not go through. No paid plan was activated. You can try again.",
  "payment.refunded.title": "Refund processed",
  "payment.refunded.body": "A refund of {currency} {refund_amount} for the {plan} plan has been processed.",
  "subscription.scheduled.title": "Plan change scheduled",
  "subscription.scheduled.body": "Your {plan} plan starts on {date}, when your current plan ends.",
  "subscription.expiring.title": "Your plan ends soon",
  "subscription.expiring.body": "Your {plan} plan ends on {date}. Plans do not renew automatically. Renew to keep its features.",
  "subscription.past_due.title": "Your plan period has ended",
  "subscription.past_due.body": "Your {plan} plan period has ended. Renew by {date} to keep its features.",
  "subscription.ended.title": "Your plan has ended",
  "subscription.ended.body": "Your {plan} plan has ended. The free plan applies now.",
  "subscription.adjusted.title": "Your plan was updated",
  "subscription.adjusted.body": "Our team updated your {plan} plan. Open THUDAKKAM to see the details.",
};

export interface Override {
  key: string;
  value_en: string;
  value_ml: string;
}

/** Admin overrides for many keys in one query. */
export async function loadOverrides(keys: string[], db: Db = pool): Promise<Map<string, Override>> {
  if (!keys.length) return new Map();
  const rows = await query<Override>(db, "SELECT key, value_en, value_ml FROM translation_strings WHERE namespace = 'notifications' AND key = ANY($1::text[])", [
    [...new Set(keys)],
  ]);
  return new Map(rows.map((r) => [r.key, r]));
}

type Params = Record<string, unknown>;

/**
 * A text in the given language with `{name}` placeholders filled. Per-language parameters (used by
 * announcements) come as {"_en": {...}, "_ml": {...}}. A missing parameter leaves the text as is,
 * like the Django version.
 */
export function render(key: string, language: Language, params: Params = {}, overrides: Map<string, Override> = new Map()): string {
  const override = overrides.get(key);
  let text: string;
  if (override) text = language === "ml" && override.value_ml ? override.value_ml : override.value_en;
  else {
    const template = TEMPLATES[key];
    if (template === undefined) throw new Error(`Unknown template ${key}`);
    text = translate(language, template);
  }
  const values: Params = { ...params, ...((params[`_${language}`] as Params | undefined) ?? {}) };
  delete values._en;
  delete values._ml;
  const names = [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!);
  if (names.some((name) => !(name in values))) return text;
  return text.replace(/\{(\w+)\}/g, (_match, name: string) => String(values[name]));
}
