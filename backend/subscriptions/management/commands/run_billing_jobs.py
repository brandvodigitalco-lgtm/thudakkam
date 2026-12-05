from django.core.management.base import BaseCommand

from subscriptions.tasks import run_billing_jobs


class Command(BaseCommand):
    help = "Expire unpaid checkouts, apply subscription period ends and scheduled plan changes, send renewal reminders."

    def handle(self, *args, **options):
        result = run_billing_jobs()
        self.stdout.write(", ".join(f"{k}={v}" for k, v in result.items()))
