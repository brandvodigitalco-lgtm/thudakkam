"""Create the first super admin. No password is set: sign-in uses mobile OTP, then the account
must enrol an authenticator app (MFA) at first sign-in."""

from django.core.management.base import BaseCommand, CommandError
from django.db import transaction

from authentication.models import RoleCode, User
from authentication.phone import normalize_phone
from authentication.services import grant_role
from core.audit import audit


class Command(BaseCommand):
    help = "Create a super admin account (OTP + authenticator sign-in; no default credentials)"

    def add_arguments(self, parser):
        parser.add_argument("--phone", help="Mobile number, e.g. +919876543210")
        parser.add_argument("--email")
        parser.add_argument("--name")

    @transaction.atomic
    def handle(self, *args, **opts):
        phone = opts["phone"] or input("Mobile number (+91…): ")
        email = (opts["email"] or input("Email: ")).strip().lower()
        name = opts["name"] or input("Full name: ")
        phone = normalize_phone(phone)
        if User.objects.filter(phone=phone).exists() or User.objects.filter(email__iexact=email).exists():
            raise CommandError("A user with this phone or email already exists")
        user = User.objects.create_superuser(phone=phone, email=email, full_name=name)
        grant_role(user, RoleCode.SUPER_ADMIN)
        audit(
            "admin.super_admin_created",
            target=user,
            reason_code="bootstrap",
            after={"via": "management_command"},
        )
        self.stdout.write(
            self.style.SUCCESS(
                f"Super admin created for {user.masked_phone}. Sign in at the admin dashboard with mobile OTP; "
                "you will be asked to set up an authenticator app."
            )
        )
