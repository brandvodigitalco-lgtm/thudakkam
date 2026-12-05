"""Development only: send a signed sandbox provider event for an order, through the same
signature, timestamp and idempotency checks as a real webhook. Refused unless the sandbox
provider is configured (production settings refuse the sandbox altogether)."""

import json
import time
import uuid

from django.core.management.base import BaseCommand, CommandError

from payments import services
from payments.models import PaymentOrder, Refund
from payments.providers import SandboxProvider, get_provider

TYPES = ["payment.captured", "payment.failed", "payment.cancelled", "refund.processed", "refund.failed"]


class Command(BaseCommand):
    help = "Simulate a signed sandbox payment event for an order (development only)."

    def add_arguments(self, parser):
        parser.add_argument("order_id")
        parser.add_argument("--type", choices=TYPES, default="payment.captured")
        parser.add_argument("--amount", help="Defaults to the order (or pending refund) amount")

    def handle(self, *args, **options):
        provider = get_provider()
        if not isinstance(provider, SandboxProvider):
            raise CommandError("The sandbox provider is not configured (PAYMENT_PROVIDER=sandbox).")
        order = PaymentOrder.objects.filter(pk=options["order_id"]).first()
        if order is None:
            raise CommandError("Order not found.")
        payload = {
            "id": f"evt_{uuid.uuid4().hex}",
            "type": options["type"],
            "order_id": order.provider_order_id,
            "amount": options["amount"] or str(order.amount),
            "currency": order.currency,
            "payment_id": f"pay_sbx_{uuid.uuid4().hex[:12]}",
        }
        if options["type"].startswith("refund."):
            refund = order.refunds.filter(status=Refund.Status.PROCESSING).first()
            if refund is None:
                raise CommandError("No refund in progress for this order.")
            payload["refund_id"] = refund.provider_refund_id
            payload["amount"] = options["amount"] or str(refund.amount)
        body = json.dumps(payload).encode()
        stamp = str(int(time.time()))
        headers = {"X-Sandbox-Signature": provider.sign(body, stamp), "X-Sandbox-Timestamp": stamp}
        outcome = services.process_webhook("sandbox", body, headers)
        self.stdout.write(f"{options['type']} → {outcome}")
