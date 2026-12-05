"""Invoices / receipts.

* One immutable invoice per paid order, created in the same transaction that marks the order
  paid. Numbers are gap-free per series: "{prefix}-{financial year}-{000001}", for example
  TDK-2026-27-000001 (financial year start month and prefix are platform settings).
* The invoice copies the tax split computed at checkout and the seller details configured at
  issue time. THUDAKKAM does not assume a tax treatment: with tax mode "none" (the default)
  the document is a payment receipt with no tax line, and blank seller details are shown as
  blank — never invented.
* Only the member's name is stored (no phone, email or address), so finance staff without
  contact-viewing permission see no contact details. No card data exists anywhere here.
"""

from zoneinfo import ZoneInfo

from django.conf import settings
from django.template.loader import render_to_string
from django.utils import timezone, translation

from core import platform_settings as ps
from payments.models import Invoice, InvoiceCounter


def financial_year_label(dt) -> str:
    local = dt.astimezone(ZoneInfo(settings.DISPLAY_TIME_ZONE))
    start_month = ps.get("billing.financial_year_start_month")
    if start_month == 1:
        return str(local.year)
    start = local.year if local.month >= start_month else local.year - 1
    return f"{start}-{(start + 1) % 100:02d}"


def next_number(issued_at) -> str:
    series = f"{ps.get('billing.invoice_prefix')}-{financial_year_label(issued_at)}"
    counter, _created = InvoiceCounter.objects.get_or_create(series=series)
    counter = InvoiceCounter.objects.select_for_update().get(pk=counter.pk)
    counter.last_number += 1
    counter.save(update_fields=["last_number", "updated_at"])
    return f"{series}-{counter.last_number:06d}"


def issue(order, sub) -> Invoice:
    """Must be called inside the transaction that marks `order` paid."""
    existing = Invoice.objects.filter(order=order).first()
    if existing is not None:
        return existing
    issued_at = order.paid_at or timezone.now()
    plan = order.price.plan
    start = sub.started_at if sub.status == "active" else sub.scheduled_for
    return Invoice.objects.create(
        number=next_number(issued_at),
        order=order,
        user=order.user,
        issued_at=issued_at,
        plan_code=plan.code,
        plan_name_en=plan.name_en,
        plan_name_ml=plan.name_ml,
        period_months=order.price.period_months,
        period_start=start,
        period_end=sub.current_period_end,
        currency=order.currency,
        subtotal=order.subtotal,
        tax_mode=order.tax_mode,
        tax_label=ps.get("billing.tax_label") if order.tax_mode != "none" else "",
        tax_rate_bp=order.tax_rate_bp,
        tax_amount=order.tax_amount,
        total=order.amount,
        billed_to={"name": order.user.full_name},
        seller={
            "name": ps.get("billing.seller_name"),
            "address": ps.get("billing.seller_address"),
            "tax_id": ps.get("billing.seller_tax_id"),
        },
        provider=order.provider,
        provider_reference=order.provider_order_id or "",
    )


def invoice_data(inv: Invoice) -> dict:
    return {
        "id": str(inv.pk),
        "number": inv.number,
        "issued_at": inv.issued_at,
        "order_id": str(inv.order_id),
        "plan": {"code": inv.plan_code, "name_en": inv.plan_name_en, "name_ml": inv.plan_name_ml},
        "period_months": inv.period_months,
        "period_start": inv.period_start,
        "period_end": inv.period_end,
        "currency": inv.currency,
        "subtotal": str(inv.subtotal),
        "tax_mode": inv.tax_mode,
        "tax_label": inv.tax_label,
        "tax_rate_percent": str(inv.tax_rate_bp / 100) if inv.tax_rate_bp else "0",
        "tax_amount": str(inv.tax_amount),
        "total": str(inv.total),
        "billed_to": inv.billed_to,
        "seller": inv.seller,
        "provider": inv.provider,
        "provider_reference": inv.provider_reference,
        "refunded_amount": str(inv.order.refunded_amount),
        "order_status": inv.order.status,
    }


def render_html(inv: Invoice, language: str = "en") -> str:
    """Self-contained printable receipt (no external assets, no scripts)."""
    with translation.override(language if language in ("en", "ml") else "en"):
        return render_to_string("payments/invoice.html", {"inv": invoice_data(inv), "lang": language})
