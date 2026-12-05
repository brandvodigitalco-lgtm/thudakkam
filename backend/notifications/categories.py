"""Notification categories and channels (Phase 7).

Every notification type belongs to exactly one category; members choose channels per category.
Essential categories (security, account, moderation, billing, support) cannot be switched off for
in-app and email, because members must be told about sign-ins, account actions, payments and
answers to their own requests. SMS and push remain optional for every category.
"""

from __future__ import annotations

from django.utils.translation import gettext_lazy as _

CHANNELS = ("in_app", "email", "sms", "push")

# Ordered: the first matching prefix wins. A type matches "x" if it equals "x" or starts with "x.".
CATEGORIES: dict[str, dict] = {
    "security": {"label": _("Security"), "essential": True, "prefixes": ("security",)},
    "account": {"label": _("Account"), "essential": True, "prefixes": ("account", "welcome")},
    "moderation": {
        "label": _("Safety and reports"),
        "essential": True,
        "prefixes": ("moderation", "report"),
    },
    "billing": {
        "label": _("Payments and subscription"),
        "essential": True,
        "prefixes": ("payment", "subscription"),
    },
    "support": {"label": _("Support"), "essential": True, "prefixes": ("support",)},
    "profile": {
        "label": _("Profile and verification"),
        "essential": False,
        "prefixes": ("profile", "verification"),
    },
    "interests": {"label": _("Interests and matches"), "essential": False, "prefixes": ("interest",)},
    "messages": {"label": _("Messages"), "essential": False, "prefixes": ("message",)},
    "family": {"label": _("Family members"), "essential": False, "prefixes": ("guardian",)},
    "brokers": {"label": _("Marriage brokers"), "essential": False, "prefixes": ("broker",)},
    "announcements": {"label": _("Announcements"), "essential": False, "prefixes": ("announcement",)},
}

# Channels an essential category always uses (when the channel itself is available).
ESSENTIAL_CHANNELS = ("in_app", "email")
# Defaults for a member who never changed a category. SMS costs money per message and needs
# registered templates, so it is off unless the member turns it on (and the channel is available).
DEFAULT_CHANNELS = {"in_app": True, "email": True, "sms": False, "push": True}


def category_of(type_: str) -> str:
    for code, spec in CATEGORIES.items():
        for prefix in spec["prefixes"]:
            if type_ == prefix or type_.startswith(prefix + "."):
                return code
    return "account"


def is_essential(category: str) -> bool:
    return bool(CATEGORIES.get(category, {}).get("essential"))


def locked(category: str, channel: str) -> bool:
    return is_essential(category) and channel in ESSENTIAL_CHANNELS
