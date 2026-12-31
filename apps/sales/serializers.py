from decimal import Decimal

from rest_framework import serializers

from apps.brands.models import Location
from apps.brands.scoping import BrandRelatedField
from apps.catalog.models import Product
from apps.core.dates import local_iso
from apps.inventory.serializers import WHOLE_UNITS, user_name

from .models import PaymentMethod, Sale, SaleReturn
from .services import returned_quantities


class CheckoutLineSerializer(serializers.Serializer):
    product = BrandRelatedField(model=Product)
    quantity = serializers.DecimalField(max_digits=14, decimal_places=3, min_value=Decimal("0.001"))
    discount = serializers.DecimalField(max_digits=14, decimal_places=2, min_value=Decimal(0), required=False, default=Decimal(0))
    price = serializers.DecimalField(max_digits=14, decimal_places=2, min_value=Decimal(0), required=False, allow_null=True)

    def validate(self, attrs):
        p = attrs["product"]
        if not p.is_active:
            raise serializers.ValidationError({"product": f"Товар «{p.name}» отключён."})
        if p.unit in WHOLE_UNITS and attrs["quantity"] != attrs["quantity"].to_integral_value():
            raise serializers.ValidationError({"quantity": f"Для «{p.get_unit_display()}» количество должно быть целым."})
        return attrs


class PaymentInputSerializer(serializers.Serializer):
    method = serializers.ChoiceField(choices=PaymentMethod.choices)
    amount = serializers.DecimalField(max_digits=14, decimal_places=2, min_value=Decimal(0))


class CheckoutSerializer(serializers.Serializer):
    location = BrandRelatedField(model=Location)
    payment_method = serializers.ChoiceField(choices=PaymentMethod.choices, required=False)
    payments = PaymentInputSerializer(many=True, required=False)
    order_discount = serializers.DecimalField(max_digits=14, decimal_places=2, min_value=Decimal(0), required=False, default=Decimal(0))
    discount_reason = serializers.CharField(required=False, allow_blank=True, default="", max_length=200)
    comment = serializers.CharField(required=False, allow_blank=True, default="")
    lines = CheckoutLineSerializer(many=True)

    def validate(self, attrs):
        if not attrs.get("payments") and not attrs.get("payment_method"):
            raise serializers.ValidationError({"payment_method": "Укажите способ оплаты."})
        return attrs

    def validate_location(self, loc):
        if loc.kind != Location.Kind.STORE:
            raise serializers.ValidationError("Продавать можно только с точки продаж.")
        if not loc.is_active:
            raise serializers.ValidationError("Точка отключена.")
        return loc

    def validate_lines(self, lines):
        if not lines:
            raise serializers.ValidationError("В чеке нет товаров.")
        ids = [l["product"].id for l in lines]
        if len(ids) != len(set(ids)):
            raise serializers.ValidationError("Товар указан дважды — объедините строки.")
        return lines


def sale_payload(sale, *, with_lines=True):
    data = {
        "id": sale.id,
        "number": sale.number,
        "date": local_iso(sale.date),
        "status": sale.status,
        "location": sale.location_id,
        "location_name": sale.location.name,
        "payment_method": sale.payment_method,
        "payment_method_display": sale.get_payment_method_display(),
        "subtotal": str(sale.subtotal),
        "order_discount": str(sale.order_discount),
        "discount_total": str(sale.discount_total),
        "discount_reason": sale.discount_reason,
        "payments": [
            {"method": x.method, "method_display": x.get_method_display(), "amount": str(x.amount)} for x in sale.payments.all()
        ],
        "total": str(sale.total),
        "comment": sale.comment,
        "author_name": user_name(sale.author),
        "posted_at": local_iso(sale.posted_at),
    }
    if with_lines:
        returned = returned_quantities(sale)
        data["lines"] = [
            {
                "product": l.product_id, "sku": l.product.sku, "barcode": l.product.barcode, "name": l.product.name,
                "unit_display": l.product.get_unit_display(), "quantity": str(l.quantity), "price": str(l.price),
                "discount": str(l.discount), "order_discount": str(l.order_discount), "amount": str(l.amount),
                "returned": str(returned.get(l.product_id, Decimal(0))),
            }
            for l in sale.lines.select_related("product")
        ]
        data["returns"] = [
            {"id": r.id, "number": r.number, "date": local_iso(r.date), "status": r.status, "total": str(r.total),
             "reason_display": r.get_reason_display(), "author_name": user_name(r.author)}
            for r in sale.returns.select_related("author").order_by("-date")
        ]
    return data


class SaleListSerializer(serializers.Serializer):
    def to_representation(self, obj):
        data = sale_payload(obj, with_lines=False)
        data["lines_count"] = obj.lines_count
        data["returned_total"] = str(obj.returned_total or 0)
        return data


class ReturnLineInputSerializer(serializers.Serializer):
    product = BrandRelatedField(model=Product)
    quantity = serializers.DecimalField(max_digits=14, decimal_places=3, min_value=Decimal("0.001"))


class ReturnInputSerializer(serializers.Serializer):
    sale = BrandRelatedField(model=Sale)
    reason = serializers.ChoiceField(choices=SaleReturn.Reason.choices)
    payment_method = serializers.ChoiceField(choices=PaymentMethod.choices)
    comment = serializers.CharField(required=False, allow_blank=True, default="")
    lines = ReturnLineInputSerializer(many=True)


def return_payload(ret):
    return {
        "id": ret.id,
        "number": ret.number,
        "date": local_iso(ret.date),
        "status": ret.status,
        "sale": ret.sale_id,
        "sale_number": ret.sale.number,
        "location_name": ret.location.name,
        "reason": ret.reason,
        "reason_display": ret.get_reason_display(),
        "payment_method_display": ret.get_payment_method_display(),
        "total": str(ret.total),
        "comment": ret.comment,
        "author_name": user_name(ret.author),
        "lines": [
            {"product": l.product_id, "sku": l.product.sku, "name": l.product.name, "unit_display": l.product.get_unit_display(),
             "quantity": str(l.quantity), "amount": str(l.amount)}
            for l in ret.lines.select_related("product")
        ],
    }
