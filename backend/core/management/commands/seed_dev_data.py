"""Synthetic development users for every role. Refuses to run outside development/test.

Every account needs a password (D-16). The password comes from --password, else the
DEV_SEED_PASSWORD environment variable, else a random one printed once. There is no password in
source code."""

import os
import secrets

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from django.utils import timezone

from authentication.models import RoleCode, User
from authentication.services import grant_role

SYNTHETIC_USERS = [
    ("+919000000001", "candidate.one@example.test", "Anu Candidate", [RoleCode.CANDIDATE]),
    ("+919000000002", "candidate.two@example.test", "Arjun Candidate", [RoleCode.CANDIDATE]),
    ("+919000000010", "candidate.three@example.test", "Asha Candidate", [RoleCode.CANDIDATE]),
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

    def add_arguments(self, parser):
        parser.add_argument(
            "--password",
            help="Password for the synthetic users (default: $DEV_SEED_PASSWORD, else a random one)",
        )

    @transaction.atomic
    def handle(self, *args, **options):
        if settings.ENVIRONMENT not in {"development", "test"}:
            raise CommandError("seed_dev_data only runs when ENVIRONMENT is development or test")
        given = options.get("password") or os.environ.get("DEV_SEED_PASSWORD", "")
        password = given or secrets.token_urlsafe(12)
        set_count = 0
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
            # New users, users without a password, and every user when a password was given.
            if created or given or not user.has_usable_password():
                user.set_password(password)
                user.save(update_fields=["password"])
                set_count += 1
            for role in roles:
                grant_role(user, role)
            self.stdout.write(f"{'created' if created else 'exists '} {phone} {', '.join(roles)}")
        self._seed_profiles(now)
        self._seed_broker(now)
        self._seed_placeholder_prices()
        if set_count and not given:
            self.stdout.write(f"Password set for {set_count} synthetic user(s): {password}")
        elif set_count:
            self.stdout.write(f"Password set for {set_count} synthetic user(s) from the supplied value.")
        self.stdout.write(
            self.style.SUCCESS(
                "Synthetic users ready. Sign in with the mobile number or email and the password, then the "
                "mobile OTP; with the console SMS provider in development the code is returned in the "
                "dev_code field of the response (it is never written to the log)."
            )
        )

    def _seed_profiles(self, now):
        """Synthetic profiles: two approved (discovery, shortlists, interests) and one submitted and
        waiting for review (the admin approval queue). Never overwrites a profile already filled in."""
        from datetime import date

        from candidates.models import CandidateProfile
        from candidates.services import compute_completeness, get_or_create_profile, preferences_of
        from core.models import Country

        india = Country.objects.filter(iso2="IN").first()
        if india is None:
            self.stdout.write("skipped profiles: run seed_reference_data first")
            return
        approved, submitted = CandidateProfile.Status.APPROVED, CandidateProfile.Status.SUBMITTED
        samples = {
            "+919000000001": ("woman", date(1997, 5, 14), "Kochi", ["man"], approved),
            "+919000000002": ("man", date(1995, 9, 2), "Thrissur", ["woman"], approved),
            "+919000000010": ("woman", date(1998, 1, 20), "Kozhikode", ["man"], submitted),
        }
        for phone, (gender, dob, city, seeking, status) in samples.items():
            user = User.objects.filter(phone=phone).first()
            if user is None:
                continue
            profile = get_or_create_profile(user)
            if profile.gender:
                continue
            profile.gender = gender
            profile.date_of_birth = dob
            profile.marital_status = "never_married"
            profile.current_country = india
            profile.city = city
            profile.occupation = "Software engineer"
            profile.education_level = "bachelors"
            profile.about = "Synthetic development profile."
            profile.status = status
            profile.submitted_at = now
            profile.approved_at = now if status == approved else None
            profile.completeness_pct = compute_completeness(profile)
            profile.save()
            prefs = preferences_of(profile)
            prefs.seeking_genders = seeking
            prefs.save(update_fields=["seeking_genders"])
            self.stdout.write(f"profile  {phone} {status} (synthetic)")

    def _seed_broker(self, now):
        """An approved synthetic broker profile so the broker dashboard can be tried locally. It is
        linked to no candidate: candidates still have to accept an invitation and grant permissions."""
        from brokers.models import BrokerProfile
        from core.models import Language

        user = User.objects.filter(phone="+919000000004").first()
        if user is None:
            return
        bp, created = BrokerProfile.objects.get_or_create(user=user)
        if not created and bp.submitted_at:
            return
        bp.business_name = "Synthetic Marriage Bureau"
        bp.service_areas = ["Kochi", "Thrissur"]
        bp.about = "Synthetic development broker."
        bp.status = BrokerProfile.Status.APPROVED
        bp.submitted_at = bp.decided_at = now
        bp.save()
        malayalam = Language.objects.filter(code="ml").first()
        if malayalam:
            bp.languages.add(malayalam)
        self.stdout.write("broker   +919000000004 approved (synthetic)")

    def _seed_placeholder_prices(self):
        """DEVELOPMENT PLACEHOLDER prices so checkout can be tried with the sandbox provider.
        They are flagged `is_placeholder` (shown as such in every UI; refused by checkout unless the
        sandbox provider is in use) and are NOT proposed prices — final prices are decision D-2."""
        from subscriptions.models import Plan, PlanPrice

        placeholders = {"individual_premium": "1.00", "broker_starter": "2.00"}
        for code, amount in placeholders.items():
            plan = Plan.objects.filter(code=code, is_archived=False).first()
            if plan is None:
                continue
            PlanPrice.objects.get_or_create(
                plan=plan,
                period_months=1,
                currency="INR",
                market="IN",
                is_active=True,
                defaults={"amount": amount, "is_placeholder": True},
            )
            if not plan.is_active:
                plan.is_active = True
                plan.save(update_fields=["is_active", "updated_at"])
            self.stdout.write(f"price    {code} INR {amount}/month PLACEHOLDER (development only)")
