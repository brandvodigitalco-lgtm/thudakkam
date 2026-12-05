"""Periodic moderation job (Celery beat: CELERY_BEAT_SCHEDULE["lift-expired-moderation-actions"];
also `manage.py lift_expired_moderation_actions`). Sign-in lifts the signing-in member's expired
actions; this job covers members who do not sign in, so a temporary suspension never outlasts its
end time in the admin dashboard or in other members' views. Idempotent."""

import logging

from celery import shared_task

logger = logging.getLogger("thudakkam.moderation")


@shared_task
def lift_expired_actions() -> int:
    from moderation.services import lift_expired

    lifted = lift_expired()
    if lifted:
        logger.info("expired moderation actions lifted", extra={"lifted": lifted})
    return lifted
