"""Daily retention purge (Celery beat: CELERY_BEAT_SCHEDULE["retention-purge"]; also
`manage.py purge_expired_data`). Does nothing while every `retention.*` setting is 0."""

import logging

from celery import shared_task

logger = logging.getLogger("thudakkam.retention")


@shared_task
def retention_purge() -> dict:
    from core.retention import run_all

    counts = run_all()
    if any(counts.values()):
        logger.info("retention purge", extra={"counts": counts})
    return counts
