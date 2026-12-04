"""Create the first super admin (no default credentials exist).

The password is typed at a hidden prompt, or read from the environment variable named by
--password-env for automated setups. Sign-in then needs the password, a mobile OTP and an
authenticator app, which the account must enrol at first sign-in (D-16)."""

import getpass
import os

from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction

from authentication.models import RoleCode, User
from authentication.phone import normalize_phone
from authentication.services import grant_role
from core.audit import audit


class Command(BaseCommand):
    help = "Create a super admin account (password + OTP + authenticator sign-in; no default credentials)"

    def add_arguments(self, parser):
        parser.add_argument("--phone", help="Mobile number, e.g. +919876543210")
        parser.add_argument("--email")
        parser.add_argument("--name")
        parser.add_argument(
            "--password-env",
            metavar="VAR",
            help="Read the password from this environment variable instead of prompting",
        )

    def _password(self, opts, candidate: User) -> str:
        if opts.get("password_env"):
            password = os.environ.get(opts["password_env"], "")
            if not password:
                raise CommandError(f"Environment variable {opts['password_env']} is empty or not set")
        else:
            password = getpass.getpass("Password: ")
            if password != getpass.getpass("Password (again): "):
                raise CommandError("The passwords do not match")
        try:
            validate_password(password, candidate)
        except ValidationError as exc:
            raise CommandError(" ".join(exc.messages)) from exc
        return password

    @transaction.atomic
    def handle(self, *args, **opts):
        phone = opts["phone"] or input("Mobile number (+91…): ")
        email = (opts["email"] or input("Email: ")).strip().lower()
        name = opts["name"] or input("Full name: ")
        phone = normalize_phone(phone)
        if User.objects.filter(phone=phone).exists() or User.objects.filter(email__iexact=email).exists():
            raise CommandError("A user with this phone or email already exists")
        password = self._password(opts, User(phone=phone, email=email, full_name=name))
        user = User.objects.create_superuser(phone=phone, email=email, full_name=name)
        user.set_password(password)
        user.save(update_fields=["password"])
        grant_role(user, RoleCode.SUPER_ADMIN)
        audit(
            "admin.super_admin_created",
            target=user,
            reason_code="bootstrap",
            after={"via": "management_command"},
        )
        self.stdout.write(
            self.style.SUCCESS(
                f"Super admin created for {user.masked_phone}. Sign in at the admin dashboard with the password "
                "and mobile OTP; you will be asked to set up an authenticator app."
            )
        )
