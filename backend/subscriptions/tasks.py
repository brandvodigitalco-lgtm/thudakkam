"""Periodic billing job (Celery beat: CELERY_BEAT_SCHEDULE["billing-jobs"]; also
`manage.py run_billing_jobs`). Every step is idempotent, and the same transitions also run on
read, so a delayed job never extends paid access."""

import logging

from celery import shared_task

logger = logging.getLogger("thudakkam.billing")


def run_billing_jobs() -> dict:
    from payments import services as payments
    from subscriptions import services as subs

    result = {
        "orders_expired": payments.expire_stale_orders(),
        "subscriptions_changed": subs.sync(),
        "reminders_sent": subs.send_renewal_reminders(),
    }
    logger.info("billing jobs finished", extra=result)
    return result


@shared_task
def billing_jobs() -> dict:
    return run_billing_jobs()
