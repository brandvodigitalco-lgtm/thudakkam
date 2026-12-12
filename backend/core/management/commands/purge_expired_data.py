"""Run the retention purge jobs now (core/retention.py). Does nothing while every `retention.*`
platform setting is 0, which is the default until the retention decision D-12 is made."""

from django.core.management.base import BaseCommand

from core.retention import run_all


class Command(BaseCommand):
    help = "Delete data past its retention period (messages, OTP records, sessions, recently viewed)."

    def handle(self, *args, **options):
        counts = run_all()
        self.stdout.write(", ".join(f"{name}: {n}" for name, n in counts.items()))
