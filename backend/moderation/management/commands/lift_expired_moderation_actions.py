"""Close moderation actions whose end time has passed and reinstate accounts whose temporary
suspension ended. Sign-in also does this for the account signing in; this job covers the rest."""

from django.core.management.base import BaseCommand

from moderation.services import lift_expired


class Command(BaseCommand):
    help = "Lift expired temporary moderation actions."

    def handle(self, *args, **options):
        self.stdout.write(f"Lifted {lift_expired()} expired action(s).")
