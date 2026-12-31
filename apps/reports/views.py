"""Отчёты бренда. Все даты — в часовом поясе бренда (активируется при проверке бренда),
поэтому Trunc*/__date группируют по местным суткам.

Общие параметры: date_from, date_to (YYYY-MM-DD, по умолчанию — последние 30 дней), location, category.
"""

from datetime import date, timedelta
from decimal import Decimal

from django.db.models import Count, DateField, DecimalField, ExpressionWrapper, F, Q, Sum, Value
from django.db.models.functions import Coalesce, ExtractHour, ExtractIsoWeekDay, TruncDate, TruncMonth, TruncWeek
from django.utils import timezone
from django.utils.dateparse import parse_date
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.brands.models import Location
from apps.brands.scoping import BrandMember
from apps.catalog.models import Category, Product
from apps.catalog.schema import descendant_ids
from apps.core.dates import local_iso
from apps.inventory import services as inv
from apps.inventory.models import Inventory, InventoryLine, Receipt, Stock, StockMove, Transfer, TransferLine, WriteOff
from apps.sales.models import Sale, SaleLine, SalePayment, SaleReturn, SaleReturnLine

ZERO = Value(Decimal(0), output_field=DecimalField(max_digits=16, decimal_places=3))
MONEY0 = Value(Decimal(0), output_field=DecimalField(max_digits=16, decimal_places=2))


def s(v):
    return str(v if v is not None else 0)


def m2(v):
    return Decimal(v or 0).quantize(Decimal("0.01"))


def period(p, default_days=30):
    today = timezone.localdate()
    d_to = parse_date(p.get("date_to") or "") or today
    d_from = parse_date(p.get("date_from") or "") or (d_to - timedelta(days=default_days - 1))
    if d_from > d_to:
        raise ValidationError({"date_from": "Начало периода позже конца."})
    if (d_to - d_from).days > 731:
        raise ValidationError({"date_from": "Период не длиннее двух лет."})
    return d_from, d_to


def int_param(p, key):
    v = p.get(key)
    return int(v) if v and v.isdigit() else None


class ReportView(APIView):
    permission_classes = [BrandMember]


# ---------- сводка (дашборд) ----------


class SummaryView(ReportView):
    def get(self, request, brand):
        b = request.brand
        today = timezone.localdate()
        sales = Sale.objects.filter(brand=b, status="posted")
        returns = SaleReturn.objects.filter(brand=b, status="posted")

        def window(days, shift=0, until=None):
            end = today - timedelta(days=shift)
            start = end - timedelta(days=days - 1)
            qs = sales.filter(date__date__gte=start, date__date__lte=end)
            rq = returns.filter(date__date__gte=start, date__date__lte=end)
            if until is not None:  # тот же момент суток — честное сравнение с неполным «сегодня»
                qs, rq = qs.filter(date__lte=until), rq.filter(date__lte=until)
            a = qs.aggregate(n=Count("id"), t=Sum("total"), d=Sum("discount_total"))
            r = rq.aggregate(t=Sum("total"))["t"] or 0
            n, t = a["n"] or 0, a["t"] or Decimal(0)
            return {"checks": n, "revenue": s(t), "returns": s(r), "net": s(t - r), "avg": s((t / n).quantize(Decimal("0.01")) if n else 0)}

        days = 30
        start = today - timedelta(days=days - 1)
        by_day = {
            r["d"]: r for r in sales.filter(date__date__gte=start).annotate(d=TruncDate("date"))
            .values("d").annotate(t=Sum("total"), n=Count("id")).order_by()
        }
        daily = [
            {"date": (start + timedelta(days=i)).isoformat(),
             "revenue": s(by_day.get(start + timedelta(days=i), {}).get("t")),
             "checks": by_day.get(start + timedelta(days=i), {}).get("n", 0)}
            for i in range(days)
        ]

        stores_today = [
            {"location": r["location__name"], "checks": r["n"], "revenue": s(r["t"])}
            for r in sales.filter(date__date=today).values("location__name").annotate(n=Count("id"), t=Sum("total")).order_by("-t")
        ]
        week_start = today - timedelta(days=6)
        top = (
            SaleLine.objects.filter(document__brand=b, document__status="posted", document__date__date__gte=week_start)
            .values("product_id", "product__sku", "product__name").annotate(q=Sum("quantity"), t=Sum("amount")).order_by("-t")[:8]
        )
        # следим за магазинами: минимумы складов в сводку не выводим
        low = Stock.objects.filter(brand=b, min_quantity__gt=0, quantity__lt=F("min_quantity"), location__is_active=True,
                                   location__kind="store", product__is_active=True)
        low_list = low.select_related("product", "location").order_by("quantity")[:8]
        low_by_store = list(low.values("location_id", "location__name").annotate(n=Count("id")).order_by("-n"))
        transit = TransferLine.objects.filter(document__brand=b, document__status="shipped")
        from .purchase import purchase_needs

        wh = Location.objects.filter(brand=b, kind="warehouse", is_active=True).order_by("sort_order", "name").first()
        need = [r for r in purchase_needs(b, warehouse=wh) if Decimal(r["order"]) > 0]
        need.sort(key=lambda r: (r["days_left"] is None, r["days_left"] if r["days_left"] is not None else 0))

        recent = []
        for model, path, title in (
            (Receipt, "docs/receipts", "Оприходование"), (WriteOff, "docs/writeoffs", "Списание"),
            (Transfer, "docs/transfers", "Перемещение"), (Inventory, "docs/inventories", "Инвентаризация"),
            (SaleReturn, "sales/returns", "Возврат"),
        ):
            for d in model.objects.filter(brand=b).select_related("author").order_by("-updated_at")[:5]:
                recent.append({"title": title, "path": path, "id": d.id, "number": d.number, "status": d.status,
                               "updated_at": local_iso(d.updated_at), "author": inv_user(d.author)})
        recent.sort(key=lambda x: x["updated_at"], reverse=True)

        return Response({
            "today": window(1), "yesterday": window(1, 1, until=timezone.now() - timedelta(days=1)),
            "week": window(7), "prev_week": window(7, 7),
            "month": window(30), "prev_month": window(30, 30),
            "daily": daily,
            "stores_today": stores_today,
            "top_products": [{"product": r["product_id"], "sku": r["product__sku"], "name": r["product__name"], "quantity": s(r["q"]), "revenue": s(r["t"])} for r in top],
            "low_stock": {
                "count": low.count(),
                "items": [{"product": x.product_id, "sku": x.product.sku, "name": x.product.name, "location": x.location.name,
                           "quantity": s(x.quantity), "min_quantity": s(x.min_quantity)} for x in low_list],
                "by_store": [{"location": r["location_id"], "location_name": r["location__name"], "count": r["n"]} for r in low_by_store],
            },
            "in_transit": {"transfers": transit.values("document").distinct().count(), "quantity": s(transit.aggregate(q=Sum("quantity"))["q"])},
            "purchase": {"count": len(need), "items": [
                {"product": r["product"], "sku": r["sku"], "name": r["name"], "order": r["order"], "days_left": r["days_left"],
                 "unit_display": r["unit_display"]} for r in need[:6]
            ]},
            "recent_docs": recent[:8],
        })


def inv_user(u):
    return (u.get_full_name() or u.username) if u else None


# ---------- продажи ----------

GROUPS = {"day", "week", "month", "weekday", "hour", "location", "seller", "payment", "product", "category"}
WEEKDAYS = ["", "Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"]


class SalesReportView(ReportView):
    """group_by: day|week|month|weekday|hour|location|seller|payment|product|category.
    Метрики: чеки, количество, выручка (после скидок), скидки, возвраты, чистая выручка."""

    def get(self, request, brand):
        b, p = request.brand, request.query_params
        d_from, d_to = period(p)
        group = p.get("group_by") or "day"
        if group not in GROUPS:
            raise ValidationError({"group_by": "Неизвестная группировка."})
        loc, cat = int_param(p, "location"), int_param(p, "category")
        sales = Sale.objects.filter(brand=b, status="posted", date__date__gte=d_from, date__date__lte=d_to)
        if loc:
            sales = sales.filter(location_id=loc)
        lines = SaleLine.objects.filter(document__in=sales)
        rlines = SaleReturnLine.objects.filter(
            document__brand=b, document__status="posted", document__date__date__gte=d_from, document__date__date__lte=d_to,
            **({"document__location_id": loc} if loc else {}),
        )
        if cat:
            cats = descendant_ids(b, cat)
            lines, rlines = lines.filter(product__category_id__in=cats), rlines.filter(product__category_id__in=cats)

        # ключ группировки для строк продаж и строк возвратов
        key = {
            "day": (TruncDate("document__date"), "d"), "week": (TruncWeek("document__date", output_field=DateField()), "d"),
            "month": (TruncMonth("document__date", output_field=DateField()), "d"), "weekday": (ExtractIsoWeekDay("document__date"), "d"),
            "hour": (ExtractHour("document__date"), "d"), "location": (F("document__location__name"), "d"),
            "seller": (F("document__author_id"), "d"), "product": (F("product_id"), "d"),
            "category": (F("product__category__name"), "d"),
        }
        rows: dict = {}

        def row(k):
            return rows.setdefault(k, {"key": k, "checks": 0, "quantity": Decimal(0), "revenue": Decimal(0), "discount": Decimal(0), "returns": Decimal(0)})

        if group == "payment":
            for r in SalePayment.objects.filter(sale__in=sales).values("method").annotate(t=Sum("amount"), n=Count("sale", distinct=True)).order_by():
                x = row(r["method"])
                x["revenue"], x["checks"] = r["t"], r["n"]
            for r in SaleReturn.objects.filter(brand=b, status="posted", date__date__gte=d_from, date__date__lte=d_to,
                                               **({"location_id": loc} if loc else {})).values("payment_method").annotate(t=Sum("total")).order_by():
                row(r["payment_method"])["returns"] = r["t"]
        else:
            expr, _ = key[group]
            agg = lines.annotate(k=expr).values("k").annotate(
                q=Sum("quantity"), t=Sum("amount"), dsc=Sum(F("discount") + F("order_discount")), n=Count("document", distinct=True)
            ).order_by()
            for r in agg:
                x = row(r["k"])
                x.update(checks=r["n"], quantity=r["q"], revenue=r["t"], discount=r["dsc"])
            ragg = rlines.annotate(k=expr).values("k").annotate(t=Sum("amount")).order_by()
            for r in ragg:
                row(r["k"])["returns"] = r["t"]

        # подписи
        labels = {}
        if group == "product":
            labels = {x.id: f"{x.sku} {x.name}" for x in Product.objects.filter(id__in=[k for k in rows if k])}
        elif group == "seller":
            from django.contrib.auth import get_user_model

            labels = {u.id: inv_user(u) for u in get_user_model().objects.filter(id__in=[k for k in rows if k])}
        out = []
        for k, x in rows.items():
            if group in ("day", "week", "month"):
                label = k.isoformat() if k else "—"
            elif group == "weekday":
                label = WEEKDAYS[k] if k else "—"
            elif group == "hour":
                label = f"{k:02d}:00" if k is not None else "—"
            elif group == "payment":
                label = dict(SalePayment._meta.get_field("method").choices).get(k, k)
            elif group in ("product", "seller"):
                label = labels.get(k, "—")
            else:
                label = k or "—"
            out.append({
                "key": str(k) if k is not None else None, "label": label, "checks": x["checks"],
                "quantity": s(x["quantity"]), "revenue": s(x["revenue"]), "discount": s(x["discount"]),
                "returns": s(x["returns"]), "net": s((x["revenue"] or 0) - (x["returns"] or 0)),
            })

        # временные ряды — по порядку и без пропусков дней
        if group == "day":
            have = {r["key"]: r for r in out}
            out = []
            for i in range((d_to - d_from).days + 1):
                dd = (d_from + timedelta(days=i)).isoformat()
                out.append(have.get(dd) or {"key": dd, "label": dd, "checks": 0, "quantity": "0", "revenue": "0", "discount": "0", "returns": "0", "net": "0"})
        elif group in ("week", "month", "weekday", "hour"):
            out.sort(key=lambda r: (r["key"] is None, r["key"] if group in ("week", "month") else int(r["key"] or 0)))
        else:
            out.sort(key=lambda r: Decimal(r["net"]), reverse=True)

        tot = sales.aggregate(n=Count("id"), t=Sum("total"), d=Sum("discount_total"))
        if cat:  # при фильтре категории итоги — по строкам
            la = lines.aggregate(t=Sum("amount"), d=Sum(F("discount") + F("order_discount")), n=Count("document", distinct=True))
            tot = {"n": la["n"], "t": la["t"], "d": la["d"]}
        ret_total = rlines.aggregate(t=Sum("amount"))["t"] or Decimal(0)
        return Response({
            "date_from": d_from.isoformat(), "date_to": d_to.isoformat(), "group_by": group,
            "totals": {"checks": tot["n"] or 0, "revenue": s(tot["t"]), "discount": s(tot["d"]), "returns": s(ret_total),
                       "net": s((tot["t"] or 0) - ret_total),
                       "avg": s(((tot["t"] or 0) / tot["n"]).quantize(Decimal("0.01")) if tot["n"] else 0)},
            "rows": out,
        })


# ---------- скидки ----------


class DiscountsReportView(ReportView):
    """Чеки со скидкой за период: разрезы по причине и продавцу, список чеков с комментариями."""

    def get(self, request, brand):
        b, p = request.brand, request.query_params
        d_from, d_to = period(p)
        qs = Sale.objects.filter(brand=b, status="posted", discount_total__gt=0, date__date__gte=d_from, date__date__lte=d_to)
        if loc := int_param(p, "location"):
            qs = qs.filter(location_id=loc)
        if seller := int_param(p, "seller"):
            qs = qs.filter(author_id=seller)
        if reason := (p.get("reason") or "").strip():
            qs = qs.filter(discount_reason=reason)
        all_sales = Sale.objects.filter(brand=b, status="posted", date__date__gte=d_from, date__date__lte=d_to).aggregate(t=Sum("subtotal"))
        tot = qs.aggregate(n=Count("id"), d=Sum("discount_total"), sub=Sum("subtotal"))

        def grp(field, names=None):
            return [
                {"label": (names.get(r[field]) if names else r[field]) or "—", "checks": r["n"], "discount": s(r["d"]),
                 "share": s((r["d"] / r["sub"] * 100).quantize(Decimal("0.1")) if r["sub"] else 0)}
                for r in qs.values(field).annotate(n=Count("id"), d=Sum("discount_total"), sub=Sum("subtotal")).order_by("-d")
            ]

        from django.contrib.auth import get_user_model

        sellers = {u.id: inv_user(u) for u in get_user_model().objects.filter(id__in=qs.values("author_id"))}

        page = qs.select_related("location", "author").order_by("-discount_total", "-date")[:500]
        return Response({
            "date_from": d_from.isoformat(), "date_to": d_to.isoformat(),
            "totals": {"checks": tot["n"] or 0, "discount": s(tot["d"]),
                       "share_of_sales": s(((tot["d"] or 0) / all_sales["t"] * 100).quantize(Decimal("0.1")) if all_sales["t"] else 0)},
            "by_reason": grp("discount_reason"),
            "by_seller": grp("author_id", sellers),
            "sales": [
                {"id": x.id, "number": x.number, "date": local_iso(x.date), "location": x.location.name, "seller": inv_user(x.author),
                 "subtotal": s(x.subtotal), "discount": s(x.discount_total), "total": s(x.total),
                 "percent": s((x.discount_total / x.subtotal * 100).quantize(Decimal("0.1")) if x.subtotal else 0),
                 "reason": x.discount_reason, "comment": x.comment}
                for x in page
            ],
        })


# ---------- оборотная ведомость ----------

IN_TYPES = {"receipt": "Оприходование", "transfer_in": "Приход по перемещению", "return": "Возвраты", "inventory": "Инвентаризация"}
OUT_TYPES = {"sale": "Продажи", "writeoff": "Списание", "transfer_out": "Отправка перемещением", "inventory": "Инвентаризация"}


class TurnoverView(ReportView):
    """Начальный остаток + приход − расход = конечный остаток, по товарам за период (на складе или по всем)."""

    def get(self, request, brand):
        b, p = request.brand, request.query_params
        d_from, d_to = period(p)
        moves = StockMove.objects.filter(brand=b)
        if loc := int_param(p, "location"):
            moves = moves.filter(location_id=loc)
        if cat := int_param(p, "category"):
            moves = moves.filter(product__category_id__in=descendant_ids(b, cat))
        if q := (p.get("search") or "").strip():
            moves = moves.filter(Q(product__name__icontains=q) | Q(product__sku__icontains=q))

        before = moves.filter(moved_at__date__lt=d_from)
        within = moves.filter(moved_at__date__gte=d_from, moved_at__date__lte=d_to)
        rows: dict = {}

        def row(pid):
            return rows.setdefault(pid, {"opening": Decimal(0), "in": Decimal(0), "out": Decimal(0), "in_by": {}, "out_by": {}})

        for r in before.values("product_id").annotate(q=Sum("quantity")).order_by():
            row(r["product_id"])["opening"] = r["q"]
        for r in within.values("product_id", "doc_type").annotate(
            pos=Coalesce(Sum("quantity", filter=Q(quantity__gt=0)), ZERO), neg=Coalesce(Sum("quantity", filter=Q(quantity__lt=0)), ZERO)
        ).order_by():
            x = row(r["product_id"])
            if r["pos"]:
                x["in"] += r["pos"]
                x["in_by"][r["doc_type"]] = s(r["pos"])
            if r["neg"]:
                x["out"] += -r["neg"]
                x["out_by"][r["doc_type"]] = s(-r["neg"])

        prods = {x.id: x for x in Product.objects.filter(id__in=rows).select_related("category")}
        out = []
        for pid, x in rows.items():
            if not (x["opening"] or x["in"] or x["out"]):
                continue
            pr = prods[pid]
            out.append({
                "product": pid, "sku": pr.sku, "name": pr.name, "category": pr.category.name, "unit_display": pr.get_unit_display(),
                "opening": s(x["opening"]), "in": s(x["in"]), "out": s(x["out"]), "closing": s(x["opening"] + x["in"] - x["out"]),
                "in_by": x["in_by"], "out_by": x["out_by"],
            })
        out.sort(key=lambda r: r["name"])
        totals = {k: s(sum(Decimal(r[k]) for r in out)) for k in ("opening", "in", "out", "closing")}
        count = len(out)
        if p.get("all") != "1":  # экран — страницами, выгрузка в Excel — целиком
            size = min(int(p["page_size"]) if (p.get("page_size") or "").isdigit() else 200, 1000) or 200
            page = max(int(p["page"]) if (p.get("page") or "").isdigit() else 1, 1)
            out = out[(page - 1) * size: page * size]
        return Response({
            "date_from": d_from.isoformat(), "date_to": d_to.isoformat(), "count": count,
            "in_types": IN_TYPES, "out_types": OUT_TYPES, "totals": totals, "rows": out,
        })


# ---------- стоимость остатков ----------


class StockValueView(ReportView):
    def get(self, request, brand):
        b = request.brand
        value = ExpressionWrapper(F("quantity") * F("product__price"), output_field=DecimalField(max_digits=18, decimal_places=2))
        qs = Stock.objects.filter(brand=b, quantity__gt=0, location__is_active=True)
        # псевдонимы qty/val: «quantity» перекрыл бы поле в выражении стоимости
        by_loc = qs.values("location_id", "location__name", "location__kind").annotate(
            positions=Count("id"), qty=Sum("quantity"), val=Sum(value)
        ).order_by("-val")
        by_cat = qs.values("product__category__name").annotate(positions=Count("product", distinct=True), qty=Sum("quantity"), val=Sum(value)).order_by("-val")
        total = qs.aggregate(v=Sum(value), q=Sum("quantity"), n=Count("product", distinct=True))
        return Response({
            "totals": {"value": s(m2(total["v"])), "quantity": s(total["q"]), "products": total["n"] or 0},
            "by_location": [{"location": r["location__name"], "kind": r["location__kind"], "positions": r["positions"],
                             "quantity": s(r["qty"]), "value": s(m2(r["val"]))} for r in by_loc],
            "by_category": [{"category": r["product__category__name"], "positions": r["positions"],
                             "quantity": s(r["qty"]), "value": s(m2(r["val"]))} for r in by_cat],
        })


# ---------- в пути, расхождения, инвентаризации, нехватка ----------


class InTransitView(ReportView):
    def get(self, request, brand):
        now = timezone.now()
        lines = TransferLine.objects.filter(document__brand=request.brand, document__status="shipped").select_related(
            "document__source", "document__destination", "product")
        return Response({"rows": [
            {"transfer": l.document_id, "number": l.document.number, "source": l.document.source.name,
             "destination": l.document.destination.name, "shipped_at": local_iso(l.document.shipped_at),
             "days": (now - l.document.shipped_at).days if l.document.shipped_at else None,
             "product": l.product_id, "sku": l.product.sku, "name": l.product.name, "unit_display": l.product.get_unit_display(),
             "quantity": s(l.quantity), "value": s((l.quantity * l.product.price).quantize(Decimal("0.01")))}
            for l in lines.order_by("document__shipped_at", "document_id", "id")
        ]})


class TransferDiscrepanciesView(ReportView):
    def get(self, request, brand):
        d_from, d_to = period(request.query_params)
        lines = TransferLine.objects.filter(
            document__brand=request.brand, document__status="received",
            document__received_at__date__gte=d_from, document__received_at__date__lte=d_to,
            quantity_received__lt=F("quantity"),
        ).select_related("document__source", "document__destination", "document__received_by", "product")
        rows = [
            {"transfer": l.document_id, "number": l.document.number, "received_at": local_iso(l.document.received_at),
             "source": l.document.source.name, "destination": l.document.destination.name, "received_by": inv_user(l.document.received_by),
             "product": l.product_id, "sku": l.product.sku, "name": l.product.name, "unit_display": l.product.get_unit_display(),
             "sent": s(l.quantity), "received": s(l.quantity_received), "diff": s(l.quantity - l.quantity_received),
             "value": s(((l.quantity - l.quantity_received) * l.product.price).quantize(Decimal("0.01")))}
            for l in lines.order_by("-document__received_at")
        ]
        return Response({"date_from": d_from.isoformat(), "date_to": d_to.isoformat(), "rows": rows,
                         "totals": {"value": s(sum(Decimal(r["value"]) for r in rows)), "lines": len(rows)}})


class InventoryResultsView(ReportView):
    def get(self, request, brand):
        d_from, d_to = period(request.query_params, default_days=90)
        docs = Inventory.objects.filter(brand=request.brand, status="posted", date__date__gte=d_from, date__date__lte=d_to).select_related("location", "author")
        val = ExpressionWrapper(F("difference") * F("product__price"), output_field=DecimalField(max_digits=18, decimal_places=2))
        out = []
        for d in docs.order_by("-date"):
            a = InventoryLine.objects.filter(document=d).aggregate(
                surplus=Sum(val, filter=Q(difference__gt=0)), shortage=Sum(val, filter=Q(difference__lt=0)),
                lines=Count("id"), diff_lines=Count("id", filter=~Q(difference=0) & Q(difference__isnull=False)),
            )
            out.append({"id": d.id, "number": d.number, "date": local_iso(d.date), "location": d.location.name, "mode": d.get_mode_display(),
                        "author": inv_user(d.author), "lines": a["lines"], "diff_lines": a["diff_lines"],
                        "surplus": s(m2(a["surplus"])), "shortage": s(m2(-(a["shortage"] or 0)))})
        return Response({"date_from": d_from.isoformat(), "date_to": d_to.isoformat(), "rows": out,
                         "totals": {"surplus": s(sum(Decimal(r["surplus"]) for r in out)), "shortage": s(sum(Decimal(r["shortage"]) for r in out))}})


class LowStockView(ReportView):
    def get(self, request, brand):
        b, p = request.brand, request.query_params
        qs = Stock.objects.filter(brand=b, min_quantity__gt=0, quantity__lt=F("min_quantity"), location__is_active=True, product__is_active=True)
        if loc := int_param(p, "location"):
            qs = qs.filter(location_id=loc)
        qs = qs.select_related("product", "location").order_by("location__name", "product__name")
        transit = inv.in_transit(b, destination_ids=list({x.location_id for x in qs}))
        return Response({"rows": [
            {"product": x.product_id, "sku": x.product.sku, "name": x.product.name, "unit_display": x.product.get_unit_display(),
             "location_id": x.location_id, "location": x.location.name, "quantity": s(x.quantity), "min_quantity": s(x.min_quantity),
             "need": s(x.min_quantity - x.quantity), "in_transit": s(transit.get((x.location_id, x.product_id), 0))}
            for x in qs
        ]})



class PurchaseNeedsView(ReportView):
    """Что заказать у поставщиков. ?location= (склад-получатель), days=30, cover=14, category, search, only_order=true|false."""

    def get(self, request, brand):
        from .purchase import purchase_needs

        b, p = request.brand, request.query_params
        warehouses = list(Location.objects.filter(brand=b, kind="warehouse", is_active=True).order_by("sort_order", "name"))
        loc = int_param(p, "location")
        wh = next((w for w in warehouses if w.id == loc), warehouses[0] if warehouses else None)
        days = min(max(int_param(p, "days") or 30, 7), 365)
        cover = min(max(int_param(p, "cover") or 14, 1), 180)
        rows = purchase_needs(b, warehouse=wh, days=days, cover=cover, category=int_param(p, "category"),
                              search=(p.get("search") or "").strip() or None)
        to_order = [r for r in rows if Decimal(r["order"]) > 0]
        shown = to_order if p.get("only_order", "true") != "false" else rows
        shown.sort(key=lambda r: (r["days_left"] is None, r["days_left"] if r["days_left"] is not None else 0, r["name"]))
        return Response({
            "warehouse": wh.id if wh else None, "warehouse_name": wh.name if wh else None,
            "warehouses": [{"id": w.id, "name": w.name} for w in warehouses],
            "days": days, "cover": cover,
            "totals": {"products": len(to_order), "quantity": s(sum((Decimal(r["order"]) for r in to_order), Decimal(0))),
                       "value": s(m2(sum((Decimal(r["order"]) * Decimal(r["price"]) for r in to_order), Decimal(0))))},
            "rows": shown,
        })
