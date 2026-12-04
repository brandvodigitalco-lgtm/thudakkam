import pytest
from django.core.management import CommandError, call_command
from django.test import override_settings

from authentication.models import User

ADMIN_PASSWORD = "Synthetic-admin-pass-2026"  # noqa: S105 - synthetic test value


def test_create_super_admin_sets_the_given_password(monkeypatch):
    monkeypatch.setenv("TEST_ADMIN_PASSWORD", ADMIN_PASSWORD)
    call_command(
        "create_super_admin",
        phone="+919811100001",
        email="Root@Example.test",
        name="Root Admin",
        password_env="TEST_ADMIN_PASSWORD",
        stdout=open("/dev/null", "w"),
    )
    user = User.objects.get(phone="+919811100001")
    assert user.email == "root@example.test"
    assert "super_admin" in user.role_codes
    assert user.check_password(ADMIN_PASSWORD)
    assert not hasattr(user, "mfa_device") or user.mfa_device.confirmed_at is None  # enrols at first sign-in


def test_create_super_admin_prompts_and_rejects_weak_or_mismatched(monkeypatch):
    answers = iter(["short", "short"])
    monkeypatch.setattr("getpass.getpass", lambda _prompt="": next(answers))
    args = {"phone": "+919811100003", "email": "weak@example.test", "name": "A"}
    with pytest.raises(CommandError):
        call_command("create_super_admin", **args)
    answers = iter([ADMIN_PASSWORD, ADMIN_PASSWORD + "x"])
    with pytest.raises(CommandError, match="do not match"):
        call_command("create_super_admin", **args)
    assert not User.objects.filter(phone="+919811100003").exists()


def test_create_super_admin_refuses_duplicates(monkeypatch):
    monkeypatch.setenv("TEST_ADMIN_PASSWORD", ADMIN_PASSWORD)
    args = {
        "phone": "+919811100002",
        "email": "dup@example.test",
        "name": "A",
        "password_env": "TEST_ADMIN_PASSWORD",
    }
    call_command("create_super_admin", **args, stdout=open("/dev/null", "w"))
    with pytest.raises(CommandError):
        call_command("create_super_admin", **args)


def test_seed_dev_data_runs_in_test_and_sets_passwords():
    call_command("seed_dev_data", password=ADMIN_PASSWORD, stdout=open("/dev/null", "w"))
    users = User.objects.filter(email__endswith="@example.test")
    assert users.count() >= 9
    assert all(user.check_password(ADMIN_PASSWORD) for user in users)


def test_seed_dev_data_generates_a_password_when_none_given(monkeypatch, capsys):
    monkeypatch.delenv("DEV_SEED_PASSWORD", raising=False)
    call_command("seed_dev_data")
    printed = capsys.readouterr().out
    password = printed.split("synthetic user(s): ")[1].split()[0]
    assert User.objects.get(phone="+919000000001").check_password(password)


@pytest.mark.parametrize("environment", ["staging", "production"])
def test_seed_dev_data_refuses_outside_development(environment):
    with override_settings(ENVIRONMENT=environment), pytest.raises(CommandError):
        call_command("seed_dev_data")
