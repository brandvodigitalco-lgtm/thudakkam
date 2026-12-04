import pytest
from django.core.management import CommandError, call_command
from django.test import override_settings

from authentication.models import User


def test_create_super_admin_has_no_password_and_requires_mfa_later():
    call_command(
        "create_super_admin",
        phone="+919811100001",
        email="Root@Example.test",
        name="Root Admin",
        stdout=open("/dev/null", "w"),
    )
    user = User.objects.get(phone="+919811100001")
    assert user.email == "root@example.test"
    assert "super_admin" in user.role_codes
    assert not user.has_usable_password()


def test_create_super_admin_refuses_duplicates():
    args = {"phone": "+919811100002", "email": "dup@example.test", "name": "A"}
    call_command("create_super_admin", **args, stdout=open("/dev/null", "w"))
    with pytest.raises(CommandError):
        call_command("create_super_admin", **args)


def test_seed_dev_data_runs_in_test():
    call_command("seed_dev_data", stdout=open("/dev/null", "w"))
    assert User.objects.filter(email__endswith="@example.test").count() >= 9


@pytest.mark.parametrize("environment", ["staging", "production"])
def test_seed_dev_data_refuses_outside_development(environment):
    with override_settings(ENVIRONMENT=environment), pytest.raises(CommandError):
        call_command("seed_dev_data")
