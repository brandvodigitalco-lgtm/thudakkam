import pytest
from django.core import mail
from django.core.exceptions import ImproperlyConfigured
from django.utils import translation

from notifications.models import Notification, NotificationPreference
from notifications.providers import ConsoleSMSProvider
from notifications.services import notify
from notifications.templates_registry import render

from .conftest import make_user


def test_notify_creates_record_and_emails_on_commit(django_capture_on_commit_callbacks):
    user = make_user()
    with django_capture_on_commit_callbacks(execute=True):
        n = notify(user, "account", "welcome.title", "welcome.body")
    n.refresh_from_db()
    assert "email" in n.channels_sent and "push" in n.channels_sent
    assert mail.outbox[-1].to == [user.email]


def test_email_preference_respected(django_capture_on_commit_callbacks):
    user = make_user()
    NotificationPreference.objects.create(user=user, type="marketing", email=False, push=False)
    with django_capture_on_commit_callbacks(execute=True):
        n = notify(user, "marketing", "welcome.title", "welcome.body")
    n.refresh_from_db()
    assert n.channels_sent == [] and not mail.outbox
    assert Notification.objects.filter(user=user).count() == 1  # still in-app


def test_render_otp_template_in_both_languages():
    assert "123456" in render("otp.sms", "en", {"code": "123456", "minutes": 5})
    with translation.override("ml"):
        assert "123456" in render("otp.sms", "ml", {"code": "123456", "minutes": 5})


@pytest.mark.parametrize("environment", ["staging", "production"])
def test_console_sms_provider_refuses_outside_development(settings, environment):
    """The console provider writes OTP codes to the log, so it must never send in staging/production."""
    settings.ENVIRONMENT = environment
    sent_before = len(ConsoleSMSProvider.outbox)
    with pytest.raises(ImproperlyConfigured):
        ConsoleSMSProvider().send("+919000000001", "Your code is 123456")
    assert len(ConsoleSMSProvider.outbox) == sent_before
