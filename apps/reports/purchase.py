"""Что заказать у поставщиков — по всей сети бренда.

Для каждого активного товара, который продаётся или имеет минимальные остатки:
  продано   = продажи − возвраты за последние `days` дней, в день = продано / days;
  есть      = остаток на всех активных складах и точках + в пути между ними;
  цель      = max(в день × cover дней запаса, Σ минимумов точек + Σ минимумов складов);
Склад-получатель (warehouse) нужен только для черновика оприходования по заказу.
  заказать  = max(0, цель − есть); штучные — целыми вверх;
  хватит на = есть / в день (дней), если продажи есть.
"""

import math
from datetime import timedelta
from decimal import ROUND_CEILING, Decimal

from django.db.models import Q, Sum
from django.utils import timezone

from apps.catalog.models import Product
from apps.catalog.schema import descendant_ids
from apps.inventory.models import Stock, TransferLine
from apps.sales.models import SaleLine, SaleReturnLine

WHOLE = {"pcs", "pack", "set"}
D0 = Decimal(0)


def purchase_needs(brand, *, warehouse=None, days=30, cover=14, category=None, search=None):
    today = timezone.localdate()
    since = today - timedelta(days=days - 1)

    sold = {
        r["product_id"]: r["q"] for r in SaleLine.objects.filter(
            document__brand=brand, document__status="posted", document__date__date__gte=since
        ).values("product_id").annotate(q=Sum("quantity"))
    }
    for r in SaleReturnLine.objects.filter(
        document__brand=brand, document__status="posted", document__date__date__gte=since
    ).values("product_id").annotate(q=Sum("quantity")):
        sold[r["product_id"]] = sold.get(r["product_id"], D0) - r["q"]

    stock = {}
    for pid, kind, lid, q, m in Stock.objects.filter(brand=brand, location__is_active=True).values_list(
        "product_id", "location__kind", "location_id", "quantity", "min_quantity"
    ):
        x = stock.setdefault(pid, {"wh": D0, "stores": D0, "store_mins": D0, "wh_min": D0})
        if kind == "warehouse":
            x["wh"] += q
            x["wh_min"] += m  # минимумы всех складов: закупка — на всю сеть
        else:
            x["stores"] += q
            x["store_mins"] += m
    transit = dict(
        TransferLine.objects.filter(document__brand=brand, document__status="shipped")
        .values("product_id").annotate(q=Sum("quantity")).values_list("product_id", "q")
    )

    qs = Product.objects.filter(brand=brand, is_active=True).select_related("category")
    if category:
        qs = qs.filter(category_id__in=descendant_ids(brand, category))
    if search:
        qs = qs.filter(Q(name__icontains=search) | Q(sku__icontains=search) | Q(barcode=search))
    candidates = set(sold) | {pid for pid, x in stock.items() if x["store_mins"] or x["wh_min"]}

    rows = []
    for p in qs.filter(id__in=candidates).order_by("name"):
        x = stock.get(p.id, {"wh": D0, "stores": D0, "store_mins": D0, "wh_min": D0})
        s = max(sold.get(p.id, D0), D0)
        per_day = s / days
        have = x["wh"] + x["stores"] + transit.get(p.id, D0)
        target = max(per_day * cover, x["store_mins"] + x["wh_min"])
        order = max(target - have, D0)
        if p.unit in WHOLE:
            order = Decimal(math.ceil(order))
        else:
            order = order.quantize(Decimal("0.001"), rounding=ROUND_CEILING)
        rows.append({
            "product": p.id, "sku": p.sku, "barcode": p.barcode, "name": p.name, "category": p.category.name,
            "unit_display": p.get_unit_display(), "price": str(p.price),
            "sold": str(s.quantize(Decimal("0.001"))), "per_day": str(per_day.quantize(Decimal("0.01"))),
            "warehouses": str(x["wh"]), "stores": str(x["stores"]), "in_transit": str(transit.get(p.id, D0)),
            "store_mins": str(x["store_mins"]), "wh_min": str(x["wh_min"]),
            "days_left": None if per_day == 0 else int(have / per_day),
            "order": str(order.quantize(Decimal("0.001"))),
        })
    return rows
