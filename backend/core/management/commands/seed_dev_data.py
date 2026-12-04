"""Synthetic development users for every role. Refuses to run outside development/test."""

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from django.utils import timezone

from authentication.models import RoleCode, User
from authentication.services import grant_role

SYNTHETIC_USERS = [
    ("+919000000001", "candidate.one@example.test", "Anu Candidate", [RoleCode.CANDIDATE]),
    ("+919000000002", "candidate.two@example.test", "Arjun Candidate", [RoleCode.CANDIDATE]),
    ("+919000000003", "guardian@example.test", "Sreedevi Guardian", [RoleCode.GUARDIAN]),
    ("+919000000004", "broker@example.test", "Joseph Broker", [RoleCode.BROKER_OWNER]),
    ("+919000000005", "moderator@example.test", "Meera Moderator", [RoleCode.MODERATOR]),
    ("+919000000006", "verifier@example.test", "Vinod Verifier", [RoleCode.VERIFICATION_OFFICER]),
    ("+919000000007", "finance@example.test", "Fathima Finance", [RoleCode.FINANCE_ADMIN]),
    ("+919000000008", "support@example.test", "Suresh Support", [RoleCode.SUPPORT_ADMIN]),
    ("+919000000009", "superadmin@example.test", "Sara Superadmin", [RoleCode.SUPER_ADMIN]),
]


class Command(BaseCommand):
    help = "Create synthetic users for local development (never real personal data)"

    @transaction.atomic
    def handle(self, *args, **options):
        if settings.ENVIRONMENT not in {"development", "test"}:
            raise CommandError("seed_dev_data only runs when ENVIRONMENT is development or test")
        now = timezone.now()
        for phone, email, name, roles in SYNTHETIC_USERS:
            user, created = User.objects.get_or_create(
                phone=phone,
                defaults={
                    "email": email,
                    "full_name": name,
                    "phone_verified_at": now,
                    "is_adult_confirmed_at": now,
                    "terms_version_accepted": "2026-12-01",
                },
            )
            if created:
                user.set_unusable_password()
                user.save(update_fields=["password"])
            for role in roles:
                grant_role(user, role)
            self.stdout.write(f"{'created' if created else 'exists '} {phone} {', '.join(roles)}")
        self.stdout.write(
            self.style.SUCCESS(
                "Synthetic users ready. Sign in with mobile OTP; with the console SMS provider the code "
                "appears in the backend log and in the dev_code field of the send-otp response."
            )
        )
