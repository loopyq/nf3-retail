"""Продажи и возвраты: создание и проведение одним действием в одной транзакции.

Нехватка товара откатывает всё — и документ, и номер: в журнале не остаётся «пустых» чеков.
"""

from collections import defaultdict
from decimal import ROUND_HALF_UP, Decimal

from django.db import transaction
from django.db.models import Sum
from rest_framework.exceptions import ValidationError

from apps.inventory import services as inv

from .models import Sale, SaleLine, SalePayment, SalePaymentKind, SaleReturn, SaleReturnLine

CENT = Decimal("0.01")


def money(v) -> Decimal:
    return Decimal(v).quantize(CENT, rounding=ROUND_HALF_UP)


def _allocate(total: Decimal, weights: list[Decimal]) -> list[Decimal]:
    """Разнести сумму по строкам пропорционально весам; копейки округления — последней ненулевой строке."""
    base = sum(weights)
    if total <= 0 or base <= 0:
        return [Decimal(0)] * len(weights)
    shares = [money(total * w / base) for w in weights]
    diff = total - sum(shares)
    for i in range(len(shares) - 1, -1, -1):
        if weights[i] > 0:
            shares[i] += diff
            break
    return shares


def checkout(
    brand, user, *, location, lines, payments=None, payment_method=None, order_discount=0,
    discount_reason="", comment="", date=None, allow_price_override=False,
):
    """lines: [{product, quantity, discount, price?}]; payments: [{method, amount}] — в сумме ровно итог чека.
    Без payments весь чек оплачивается одним payment_method. Любая скидка требует причину."""
    with transaction.atomic():
        sale = Sale(brand=brand, number=inv.next_number(brand, Sale), location=location, comment=comment, author=user)
        if date:
            sale.date = date
        sale.save()

        rows, gross_sum, line_disc_sum = [], Decimal(0), Decimal(0)
        for l in lines:
            p = l["product"]
            price = money(l["price"]) if allow_price_override and l.get("price") is not None else money(p.price)
            gross = money(price * l["quantity"])
            disc = money(l.get("discount") or 0)
            if disc > gross:
                raise ValidationError({"detail": f"Скидка на «{p.name}» больше суммы строки.", "code": "bad_discount"})
            rows.append(SaleLine(document=sale, product=p, quantity=l["quantity"], price=price, discount=disc, amount=gross - disc))
            gross_sum += gross
            line_disc_sum += disc

        order_discount = money(order_discount or 0)
        after_lines = gross_sum - line_disc_sum
        if order_discount < 0 or order_discount > after_lines:
            raise ValidationError({"detail": "Скидка на чек больше суммы чека.", "code": "bad_discount"})
        for row, share in zip(rows, _allocate(order_discount, [r.amount for r in rows])):
            row.order_discount = share
            row.amount -= share
        SaleLine.objects.bulk_create(rows)

        discount_total = line_disc_sum + order_discount
        reason = (discount_reason or "").strip()
        if discount_total > 0 and not reason:
            raise ValidationError({"discount_reason": "Укажите причину скидки.", "code": "discount_reason_required"})
        total = gross_sum - discount_total

        # Оплаты
        if not payments:
            payments = [{"method": payment_method or "cash", "amount": total}]
        methods = [x["method"] for x in payments]
        if len(methods) != len(set(methods)):
            raise ValidationError({"payments": "Способ оплаты указан дважды.", "code": "bad_payments"})
        paid = sum(money(x["amount"]) for x in payments)
        if any(money(x["amount"]) <= 0 for x in payments) and total > 0:
            raise ValidationError({"payments": "Сумма каждой оплаты должна быть больше нуля.", "code": "bad_payments"})
        if paid != total:
            raise ValidationError({
                "payments": f"Оплаты в сумме {paid} не совпадают с итогом чека {total}.", "code": "bad_payments",
            })
        SalePayment.objects.bulk_create(SalePayment(sale=sale, method=x["method"], amount=money(x["amount"])) for x in payments if money(x["amount"]) > 0)

        sale.subtotal, sale.order_discount, sale.discount_total, sale.total = gross_sum, order_discount, discount_total, total
        sale.discount_reason = reason if discount_total > 0 else ""
        sale.payment_method = methods[0] if len(methods) == 1 else SalePaymentKind.MIXED
        sale.save(update_fields=["subtotal", "order_discount", "discount_total", "discount_reason", "total", "payment_method"])
        inv.post(sale, user)
    return Sale.objects.get(pk=sale.pk)


def returned_quantities(sale) -> dict[int, Decimal]:
    rows = (
        SaleReturnLine.objects.filter(document__sale=sale, document__status=SaleReturn.Status.POSTED)
        .values("product_id")
        .annotate(q=Sum("quantity"))
    )
    return {r["product_id"]: r["q"] for r in rows}


def create_return(sale, user, *, lines, reason, payment_method, comment="", date=None):
    """lines: [{product, quantity}]. Сумма — пропорционально проданной строке (с учётом скидки)."""
    with transaction.atomic():
        sale = Sale.objects.select_for_update().get(pk=sale.pk)
        if sale.status != Sale.Status.POSTED:
            raise ValidationError({"detail": "Возврат возможен только по проведённой продаже.", "code": "sale_not_posted"})
        sold = {l.product_id: l for l in sale.lines.select_related("product")}
        already = returned_quantities(sale)
        want = defaultdict(Decimal)
        for l in lines:
            want[l["product"].id] += l["quantity"]
        errors = {}
        for pid, q in want.items():
            line = sold.get(pid)
            if line is None:
                errors[str(pid)] = "Этого товара нет в продаже."
                continue
            left = line.quantity - already.get(pid, Decimal(0))
            if q > left:
                errors[str(pid)] = f"Можно вернуть не больше {inv._fmt(left)}."
        if errors:
            raise ValidationError({"detail": "Проверьте количество к возврату.", "code": "bad_return", "lines": errors})
        if not want:
            raise ValidationError({"detail": "Укажите, что возвращается.", "code": "empty"})

        ret = SaleReturn.objects.create(
            brand=sale.brand, number=inv.next_number(sale.brand, SaleReturn), sale=sale, location=sale.location,
            reason=reason, payment_method=payment_method, comment=comment, author=user,
            **({"date": date} if date else {}),
        )
        rows, total = [], Decimal(0)
        for pid, q in want.items():
            line = sold[pid]
            amount = money(line.amount * q / line.quantity)
            rows.append(SaleReturnLine(document=ret, product_id=pid, quantity=q, amount=amount))
            total += amount
        SaleReturnLine.objects.bulk_create(rows)
        ret.total = total
        ret.save(update_fields=["total"])
        inv.post(ret, user)
    return SaleReturn.objects.get(pk=ret.pk)


def cancel_sale(sale):
    if sale.returns.filter(status=SaleReturn.Status.POSTED).exists():
        raise ValidationError({"detail": "По продаже есть возвраты — сначала отмените их.", "code": "has_returns"})
    return inv.unpost(sale)
