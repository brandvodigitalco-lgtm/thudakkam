"""Delete identity document files of decided cases older than the retention setting.

Does nothing while `verification.purge_documents_after_days` is 0 (the default until the
retention decision D-12 is made). Intended for a daily scheduled job."""

from django.core.management.base import BaseCommand

from verification.services import purge_decided_documents


class Command(BaseCommand):
    help = "Purge identity documents of decided verification cases past the retention period."

    def handle(self, *args, **options):
        count = purge_decided_documents()
        self.stdout.write(f"Purged documents of {count} case(s).")
