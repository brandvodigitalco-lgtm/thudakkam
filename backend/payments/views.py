"""Provider webhooks (/api/v1/payments/webhooks/<provider>/).

Unauthenticated by design: authenticity comes from the provider signature, verified before
anything is read. The response never reveals whether an order exists."""

from drf_spectacular.utils import extend_schema
from rest_framework.permissions import AllowAny
from rest_framework.views import APIView

from core.responses import ok
from payments import services


@extend_schema(tags=["payments"])
class PaymentWebhookView(APIView):
    permission_classes = [AllowAny]
    authentication_classes: list = []
    throttle_classes: list = []

    def post(self, request, provider):
        services.process_webhook(provider, request.body, request.headers)
        return ok({"received": True})
