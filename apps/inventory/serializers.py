from datetime import timedelta
from decimal import Decimal

from django.db import transaction
from django.utils import timezone
from rest_framework import serializers

from apps.brands.models import Location
from apps.core.dates import local_iso
from apps.brands.scoping import BrandRelatedField
from apps.catalog.models import Product

from .models import Inventory, InventoryLine, Receipt, ReceiptLine, Stock, Transfer, TransferLine, WriteOff, WriteOffLine
from .services import next_number

WHOLE_UNITS = {Product.Unit.PCS, Product.Unit.PACK, Product.Unit.SET}


def user_name(u):
    return (u.get_full_name() or u.username) if u else None


class LineSerializer(serializers.Serializer):
    """Строка документа: товар + количество. Только товары своего бренда."""

    product = BrandRelatedField(model=Product)
    quantity = serializers.DecimalField(max_digits=14, decimal_places=3, min_value=Decimal("0.001"))

    def validate(self, attrs):
        p = attrs["product"]
        if p.unit in WHOLE_UNITS and attrs["quantity"] != attrs["quantity"].to_integral_value():
            raise serializers.ValidationError({"quantity": f"Для «{p.get_unit_display()}» количество должно быть целым."})
        return attrs


def line_payload(line, stock_by_product=None):
    p = line.product
    data = {
        "id": line.id,
        "product": p.id,
        "sku": p.sku,
        "barcode": p.barcode,
        "name": p.name,
        "unit_display": p.get_unit_display(),
        "price": str(p.price),
        "quantity": str(line.quantity),
    }
    if stock_by_product is not None:
        data["stock"] = str(stock_by_product.get(p.id, Decimal(0)))
    return data


class DocumentSerializer(serializers.ModelSerializer):
    """База для документов с одним складом (location) и строками lines."""

    line_model = None
    location_kinds = None  # None — любой тип склада

    location = BrandRelatedField(model=Location)
    lines = LineSerializer(many=True, required=False)
    status_display = serializers.CharField(source="get_status_display", read_only=True)
    location_name = serializers.CharField(source="location.name", read_only=True)
    author_name = serializers.SerializerMethodField()
    posted_by_name = serializers.SerializerMethodField()

    common_fields = [
        "id", "number", "date", "status", "status_display", "location", "location_name", "comment",
        "author_name", "posted_at", "posted_by_name", "created_at", "updated_at", "lines",
    ]

    class Meta:
        read_only_fields = ["number", "status", "posted_at", "created_at", "updated_at"]

    def get_author_name(self, obj):
        return user_name(obj.author)

    def get_posted_by_name(self, obj):
        return user_name(obj.posted_by)

    def validate_location(self, loc):
        if not loc.is_active:
            raise serializers.ValidationError("Склад отключён.")
        if self.location_kinds and loc.kind not in self.location_kinds:
            raise serializers.ValidationError("Для этого документа нужен другой тип склада.")
        return loc

    def validate_date(self, value):
        if value > timezone.now() + timedelta(days=1):
            raise serializers.ValidationError("Дата документа не может быть в будущем.")
        return value

    def validate_lines(self, lines):
        seen = set()
        for l in lines:
            if l["product"].id in seen:
                raise serializers.ValidationError(f"Товар {l['product'].sku} указан дважды — объедините строки.")
            seen.add(l["product"].id)
        return lines

    def validate(self, attrs):
        if self.instance and self.instance.status != "draft":
            raise serializers.ValidationError({"detail": "Проведённый документ менять нельзя. Сначала отмените проведение."})
        return attrs

    def to_representation(self, obj):
        data = super().to_representation(obj)
        lines = list(obj.lines.select_related("product"))
        stocks = dict(
            Stock.objects.filter(location_id=obj.location_id, product_id__in=[l.product_id for l in lines])
            .values_list("product_id", "quantity")
        )
        data["lines"] = [line_payload(l, stocks) for l in lines]
        return data

    def _save_lines(self, doc, lines):
        if lines is None:
            return
        doc.lines.all().delete()
        self.line_model.objects.bulk_create(
            self.line_model(document=doc, product=l["product"], quantity=l["quantity"]) for l in lines
        )

    @transaction.atomic
    def create(self, validated_data):
        lines = validated_data.pop("lines", [])
        model = self.Meta.model
        doc = model.objects.create(number=next_number(validated_data["brand"], model), **validated_data)
        self._save_lines(doc, lines)
        return doc

    @transaction.atomic
    def update(self, instance, validated_data):
        lines = validated_data.pop("lines", None)
        doc = super().update(instance, validated_data)
        self._save_lines(doc, lines)
        return doc


class DocumentListSerializer(serializers.Serializer):
    """Строка журнала документов."""

    def to_representation(self, obj):
        return {
            "id": obj.id,
            "number": obj.number,
            "date": local_iso(obj.date),
            "status": obj.status,
            "location_name": obj.location.name,
            "lines_count": obj.lines_count,
            "total_quantity": str(obj.total_quantity or 0),
            "author_name": user_name(obj.author),
            "comment": obj.comment,
            **({"reason_display": obj.get_reason_display()} if hasattr(obj, "reason") else {}),
        }


class ReceiptSerializer(DocumentSerializer):
    line_model = ReceiptLine

    class Meta(DocumentSerializer.Meta):
        model = Receipt
        fields = DocumentSerializer.common_fields


class WriteOffSerializer(DocumentSerializer):
    line_model = WriteOffLine
    reason_display = serializers.CharField(source="get_reason_display", read_only=True)

    class Meta(DocumentSerializer.Meta):
        model = WriteOff
        fields = DocumentSerializer.common_fields + ["reason", "reason_display"]


# ---------- перемещение ----------


class TransferSerializer(DocumentSerializer):
    line_model = TransferLine
    location = None
    location_name = None

    source = BrandRelatedField(model=Location)
    destination = BrandRelatedField(model=Location)
    source_name = serializers.CharField(source="source.name", read_only=True)
    destination_name = serializers.CharField(source="destination.name", read_only=True)
    shipped_by_name = serializers.SerializerMethodField()
    received_by_name = serializers.SerializerMethodField()

    class Meta(DocumentSerializer.Meta):
        model = Transfer
        fields = [f for f in DocumentSerializer.common_fields if f not in ("location", "location_name")] + [
            "source", "source_name", "destination", "destination_name",
            "shipped_at", "shipped_by_name", "received_at", "received_by_name",
        ]
        read_only_fields = DocumentSerializer.Meta.read_only_fields + ["shipped_at", "received_at"]

    def get_shipped_by_name(self, obj):
        return user_name(obj.shipped_by)

    def get_received_by_name(self, obj):
        return user_name(obj.received_by)

    def validate_source(self, loc):
        return self.validate_location(loc)

    def validate_destination(self, loc):
        return self.validate_location(loc)

    def validate(self, attrs):
        attrs = super().validate(attrs)
        src = attrs.get("source", getattr(self.instance, "source", None))
        dst = attrs.get("destination", getattr(self.instance, "destination", None))
        if src and dst and src.id == dst.id:
            raise serializers.ValidationError({"destination": "Склад-получатель должен отличаться от отправителя."})
        return attrs

    def to_representation(self, obj):
        data = serializers.ModelSerializer.to_representation(self, obj)
        lines = list(obj.lines.select_related("product"))
        pids = [l.product_id for l in lines]
        src = dict(Stock.objects.filter(location_id=obj.source_id, product_id__in=pids).values_list("product_id", "quantity"))
        dst = dict(Stock.objects.filter(location_id=obj.destination_id, product_id__in=pids).values_list("product_id", "quantity"))
        out = []
        for l in lines:
            row = line_payload(l, src)
            row["stock_destination"] = str(dst.get(l.product_id, Decimal(0)))
            row["quantity_received"] = None if l.quantity_received is None else str(l.quantity_received)
            row["discrepancy"] = None if l.discrepancy is None else str(l.discrepancy)
            out.append(row)
        data["lines"] = out
        return data


class TransferListSerializer(serializers.Serializer):
    def to_representation(self, obj):
        return {
            "id": obj.id,
            "number": obj.number,
            "date": local_iso(obj.date),
            "status": obj.status,
            "source_name": obj.source.name,
            "destination_name": obj.destination.name,
            "lines_count": obj.lines_count,
            "total_quantity": str(obj.total_quantity or 0),
            "total_received": None if obj.total_received is None else str(obj.total_received),
            "author_name": user_name(obj.author),
            "comment": obj.comment,
            "shipped_at": local_iso(obj.shipped_at),
            "received_at": local_iso(obj.received_at),
        }


# ---------- инвентаризация ----------


Q3, Q2 = Decimal("0.001"), Decimal("0.01")


def q3(d):
    return None if d is None else str(Decimal(d).quantize(Q3))


def q2(d):
    return str(Decimal(d).quantize(Q2))


def inventory_line_payload(l, book_now=None):
    p = l.product
    return {
        "product": p.id,
        "sku": p.sku,
        "barcode": p.barcode,
        "name": p.name,
        "unit_display": p.get_unit_display(),
        "price": str(p.price),
        "quantity_book": q3(l.quantity_book),
        "quantity_book_now": q3(book_now),
        "quantity_counted": q3(l.quantity_counted),
        "quantity_book_posted": q3(l.quantity_book_posted),
        "difference": q3(l.difference),
        "auto_added": l.auto_added,
        "counted_at": local_iso(l.counted_at),
    }


class InventorySerializer(DocumentSerializer):
    """Шапка инвентаризации. Строки меняются действиями fill / count / remove-line, а не PATCH."""

    lines = None
    mode_display = serializers.CharField(source="get_mode_display", read_only=True)

    class Meta(DocumentSerializer.Meta):
        model = Inventory
        fields = [f for f in DocumentSerializer.common_fields if f != "lines"] + ["mode", "mode_display"]

    def validate(self, attrs):
        attrs = super().validate(attrs)
        inst = self.instance
        if inst and "location" in attrs and attrs["location"].id != inst.location_id and inst.lines.exists():
            raise serializers.ValidationError({"location": "Склад нельзя сменить, когда подсчёт уже начат."})
        return attrs

    def create(self, validated_data):
        return Inventory.objects.create(number=next_number(validated_data["brand"], Inventory), **validated_data)

    def update(self, instance, validated_data):
        return serializers.ModelSerializer.update(self, instance, validated_data)

    def to_representation(self, obj):
        data = serializers.ModelSerializer.to_representation(self, obj)
        lines = list(obj.lines.select_related("product"))
        book = {}
        if obj.status == "draft":
            book = dict(Stock.objects.filter(location_id=obj.location_id, product_id__in=[l.product_id for l in lines])
                        .values_list("product_id", "quantity"))
        data["lines"] = [inventory_line_payload(l, book.get(l.product_id, Decimal(0)) if obj.status == "draft" else None) for l in lines]
        counted = [l for l in lines if l.quantity_counted is not None]
        data["summary"] = {
            "lines": len(lines),
            "counted": len(counted),
            "surplus": q3(sum((l.difference for l in lines if l.difference and l.difference > 0), Decimal(0))),
            "shortage": q3(sum((-l.difference for l in lines if l.difference and l.difference < 0), Decimal(0))),
            "surplus_sum": q2(sum((l.difference * l.product.price for l in lines if l.difference and l.difference > 0), Decimal(0))),
            "shortage_sum": q2(sum((-l.difference * l.product.price for l in lines if l.difference and l.difference < 0), Decimal(0))),
        }
        return data


class InventoryListSerializer(serializers.Serializer):
    def to_representation(self, obj):
        return {
            "id": obj.id,
            "number": obj.number,
            "date": local_iso(obj.date),
            "status": obj.status,
            "location_name": obj.location.name,
            "mode": obj.mode,
            "mode_display": obj.get_mode_display(),
            "lines_count": obj.lines_count,
            "counted_count": obj.counted_count,
            "surplus": q3(obj.surplus or 0),
            "shortage": q3(-(obj.shortage or 0)),
            "author_name": user_name(obj.author),
            "comment": obj.comment,
        }
