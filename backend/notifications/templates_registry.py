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
