"""Единственное место, где меняются остатки.

Принципы:
- всё в одной транзакции: и Stock, и StockMove, и статус документа;
- строки Stock блокируются select_for_update в стабильном порядке (product_id, location_id) —
  два документа, задевающие одни и те же товары, не заблокируют друг друга навсегда;
- уход в минус запрещён: ошибка содержит список «чего и сколько не хватает».
"""

from collections import defaultdict
from decimal import Decimal

from django.db import transaction
from django.utils import timezone
from rest_framework.exceptions import ValidationError

from apps.brands.models import Location
from apps.catalog.models import Product

from .models import Document, DocumentSequence, Stock, StockMove


class StockShortage(ValidationError):
    def __init__(self, shortages):
        super().__init__({"detail": "Не хватает товара — документ не проведён.", "code": "shortage", "shortages": shortages})


def next_number(brand, doc_cls) -> str:
    """Сквозная нумерация внутри бренда по типу документа: ОП-000001, ОП-000002…"""
    with transaction.atomic():
        seq, _ = DocumentSequence.objects.select_for_update().get_or_create(brand=brand, doc_type=doc_cls.DOC_TYPE)
        seq.last_number += 1
        seq.save(update_fields=["last_number"])
    return f"{doc_cls.PREFIX}-{seq.last_number:06d}"


def _fmt(q: Decimal) -> str:
    q = q.normalize()
    return format(q, "f")


def apply_moves(brand, moves, *, doc_type, doc_id, doc_number, moved_at, allow_negative=False):
    """moves: [(location_id, product_id, qty_со_знаком)]. Вызывать внутри transaction.atomic()."""
    delta = defaultdict(Decimal)
    for loc, prod, qty in moves:
        delta[(loc, prod)] += Decimal(qty)
    delta = {k: v for k, v in delta.items() if v != 0}
    if not delta:
        return

    Stock.objects.bulk_create(
        [Stock(brand=brand, location_id=loc, product_id=prod) for loc, prod in delta],
        ignore_conflicts=True,
    )
    loc_ids = {loc for loc, _ in delta}
    prod_ids = {prod for _, prod in delta}
    rows = list(
        Stock.objects.select_for_update()
        .filter(brand=brand, location_id__in=loc_ids, product_id__in=prod_ids)
        .order_by("product_id", "location_id")
    )
    by_key = {(s.location_id, s.product_id): s for s in rows}

    shortages, changed = [], []
    for key in sorted(delta, key=lambda k: (k[1], k[0])):
        s = by_key[key]
        new = s.quantity + delta[key]
        if new < 0 and not allow_negative:
            shortages.append({"location_id": key[0], "product_id": key[1], "available": s.quantity, "required": -delta[key]})
            continue
        s.quantity = new
        changed.append(s)

    if shortages:
        products = {p.id: p for p in Product.objects.filter(id__in={x["product_id"] for x in shortages})}
        locations = {l.id: l for l in Location.objects.filter(id__in={x["location_id"] for x in shortages})}
        raise StockShortage([
            {
                "product_id": x["product_id"],
                "sku": products[x["product_id"]].sku,
                "name": products[x["product_id"]].name,
                "unit": products[x["product_id"]].get_unit_display(),
                "location": locations[x["location_id"]].name,
                "available": _fmt(x["available"]),
                "required": _fmt(x["required"]),
            }
            for x in shortages
        ])

    Stock.objects.bulk_update(changed, ["quantity"])
    StockMove.objects.bulk_create(
        StockMove(
            brand=brand, location_id=loc, product_id=prod, quantity=qty,
            doc_type=doc_type, doc_id=doc_id, doc_number=doc_number, moved_at=moved_at,
        )
        for (loc, prod), qty in delta.items()
    )


def revert_moves(brand, *, doc_type, doc_id, doc_number):
    """Отменить все движения документа (с проверкой, что остатки не уйдут в минус)."""
    moves = list(StockMove.objects.filter(brand=brand, doc_type=doc_type, doc_id=doc_id))
    apply_moves(
        brand, [(m.location_id, m.product_id, -m.quantity) for m in moves],
        doc_type="_revert", doc_id=doc_id, doc_number=doc_number, moved_at=timezone.now(),
    )
    # Сторнирующие строки не храним: у отменённого документа движений нет вовсе
    StockMove.objects.filter(brand=brand, doc_type__in=[doc_type, "_revert"], doc_id=doc_id).delete()


def _lock(doc: Document) -> Document:
    return type(doc).objects.select_for_update().get(pk=doc.pk)


def check_ready(doc: Document):
    lines = list(doc.lines.select_related("product"))
    if not lines:
        raise ValidationError({"detail": "В документе нет строк.", "code": "empty"})
    inactive_loc = [l.name for l in doc.locations() if not l.is_active]
    if inactive_loc:
        raise ValidationError({"detail": f"Склад отключён: {', '.join(inactive_loc)}.", "code": "inactive_location"})
    inactive = [f"{l.product.sku} {l.product.name}" for l in lines if not l.product.is_active]
    if inactive:
        raise ValidationError({"detail": "В документе есть отключённые товары: " + "; ".join(inactive), "code": "inactive_product"})


def post(doc: Document, user):
    with transaction.atomic():
        doc = _lock(doc)
        if doc.status != Document.Status.DRAFT:
            raise ValidationError({"detail": "Документ уже проведён.", "code": "already_posted"})
        check_ready(doc)
        apply_moves(
            doc.brand, doc.build_moves(),
            doc_type=doc.DOC_TYPE, doc_id=doc.id, doc_number=doc.number, moved_at=doc.date,
        )
        doc.status = Document.Status.POSTED
        doc.posted_at = timezone.now()
        doc.posted_by = user
        doc.save(update_fields=["status", "posted_at", "posted_by", "updated_at"])
    return doc


def unpost(doc: Document):
    with transaction.atomic():
        doc = _lock(doc)
        if doc.status != Document.Status.POSTED:
            raise ValidationError({"detail": "Документ не проведён.", "code": "not_posted"})
        revert_moves(doc.brand, doc_type=doc.DOC_TYPE, doc_id=doc.id, doc_number=doc.number)
        doc.status = Document.Status.DRAFT
        doc.posted_at = None
        doc.posted_by = None
        doc.save(update_fields=["status", "posted_at", "posted_by", "updated_at"])
    return doc


# ---------- перемещения ----------


def _revert_kind(doc, move_type):
    moves = list(StockMove.objects.filter(brand=doc.brand, doc_type=move_type, doc_id=doc.id))
    apply_moves(
        doc.brand, [(m.location_id, m.product_id, -m.quantity) for m in moves],
        doc_type="_revert", doc_id=doc.id, doc_number=doc.number, moved_at=timezone.now(),
    )
    StockMove.objects.filter(brand=doc.brand, doc_type__in=[move_type, "_revert"], doc_id=doc.id).delete()


def ship(transfer, user):
    """Отправка: списать с отправителя, товар «в пути»."""
    from .models import Transfer

    with transaction.atomic():
        t = _lock(transfer)
        if t.status != Transfer.Status.DRAFT:
            raise ValidationError({"detail": "Перемещение уже отправлено.", "code": "already_shipped"})
        check_ready(t)
        now = timezone.now()
        apply_moves(
            t.brand, [(t.source_id, l.product_id, -l.quantity) for l in t.lines.all()],
            doc_type=Transfer.MOVE_OUT, doc_id=t.id, doc_number=t.number, moved_at=now,
        )
        t.status, t.shipped_at, t.shipped_by = Transfer.Status.SHIPPED, now, user
        t.save(update_fields=["status", "shipped_at", "shipped_by", "updated_at"])
    return t


def receive(transfer, user, received: dict[int, Decimal] | None = None):
    """Приёмка: received — {product_id: фактически принято}; не указано — принято столько, сколько отправлено."""
    from .models import Transfer

    received = received or {}
    with transaction.atomic():
        t = _lock(transfer)
        if t.status != Transfer.Status.SHIPPED:
            raise ValidationError({"detail": "Принять можно только перемещение «в пути».", "code": "not_shipped"})
        if not t.destination.is_active:
            raise ValidationError({"detail": "Склад-получатель отключён.", "code": "inactive_location"})
        lines = list(t.lines.all())
        known = {l.product_id for l in lines}
        if unknown := set(received) - known:
            raise ValidationError({"detail": "В приёмке есть товары, которых нет в перемещении.", "code": "unknown_lines"})
        errors = {}
        for l in lines:
            q = received.get(l.product_id, l.quantity)
            if q < 0 or q > l.quantity:
                errors[str(l.product_id)] = f"Принять можно от 0 до {_fmt(l.quantity)}."
            l.quantity_received = q
        if errors:
            raise ValidationError({"detail": "Проверьте принятое количество.", "code": "bad_received", "lines": errors})
        now = timezone.now()
        apply_moves(
            t.brand, [(t.destination_id, l.product_id, l.quantity_received) for l in lines],
            doc_type=Transfer.MOVE_IN, doc_id=t.id, doc_number=t.number, moved_at=now,
        )
        type(lines[0]).objects.bulk_update(lines, ["quantity_received"])
        t.status, t.received_at, t.received_by = Transfer.Status.RECEIVED, now, user
        t.save(update_fields=["status", "received_at", "received_by", "updated_at"])
    return t


def cancel_shipment(transfer):
    """Вернуть «в пути» обратно на склад-отправитель; перемещение снова черновик."""
    from .models import Transfer

    with transaction.atomic():
        t = _lock(transfer)
        if t.status != Transfer.Status.SHIPPED:
            raise ValidationError({"detail": "Отменить можно только отправленное и ещё не принятое перемещение.", "code": "not_shipped"})
        _revert_kind(t, Transfer.MOVE_OUT)
        t.status, t.shipped_at, t.shipped_by = Transfer.Status.DRAFT, None, None
        t.save(update_fields=["status", "shipped_at", "shipped_by", "updated_at"])
    return t


def cancel_receipt(transfer):
    """Отменить приёмку: убрать товар с получателя, перемещение снова «в пути»."""
    from .models import Transfer

    with transaction.atomic():
        t = _lock(transfer)
        if t.status != Transfer.Status.RECEIVED:
            raise ValidationError({"detail": "Перемещение ещё не принято.", "code": "not_received"})
        _revert_kind(t, Transfer.MOVE_IN)
        t.lines.update(quantity_received=None)
        t.status, t.received_at, t.received_by = Transfer.Status.SHIPPED, None, None
        t.save(update_fields=["status", "received_at", "received_by", "updated_at"])
    return t


def in_transit(brand, *, destination_ids=None, product_ids=None):
    """{(destination_id, product_id): количество в пути}."""
    from django.db.models import Sum

    from .models import Transfer, TransferLine

    qs = TransferLine.objects.filter(document__brand=brand, document__status=Transfer.Status.SHIPPED)
    if destination_ids is not None:
        qs = qs.filter(document__destination_id__in=destination_ids)
    if product_ids is not None:
        qs = qs.filter(product_id__in=product_ids)
    return {
        (r["document__destination_id"], r["product_id"]): r["q"]
        for r in qs.values("document__destination_id", "product_id").annotate(q=Sum("quantity"))
    }


def plan_from_shortage(brand, source, destination):
    """Позиции для пополнения получателя до минимума: нужно = минимум − остаток − уже в пути,
    но не больше, чем есть у отправителя. Штучные товары — целыми."""
    import math

    from .models import Stock

    short = list(
        Stock.objects.filter(brand=brand, location=destination, min_quantity__gt=0, product__is_active=True)
        .select_related("product")
    )
    if not short:
        return []
    pids = [s.product_id for s in short]
    transit = in_transit(brand, destination_ids=[destination.id], product_ids=pids)
    have_src = dict(Stock.objects.filter(location=source, product_id__in=pids).values_list("product_id", "quantity"))
    whole = {"pcs", "pack", "set"}
    plan = []
    for s in sorted(short, key=lambda x: x.product.name):
        need = s.min_quantity - s.quantity - transit.get((destination.id, s.product_id), Decimal(0))
        if need <= 0:
            continue
        if s.product.unit in whole:
            need = Decimal(math.ceil(need))
        qty = min(need, have_src.get(s.product_id, Decimal(0)))
        if s.product.unit in whole:
            qty = Decimal(math.floor(qty))
        if qty > 0:
            plan.append((s.product, qty))
    return plan


# ---------- инвентаризация ----------


class BookChanged(ValidationError):
    def __init__(self, changes):
        super().__init__({
            "detail": "Пока шёл подсчёт, учётный остаток части товаров изменился. Проверьте и подтвердите проведение.",
            "code": "book_changed",
            "changes": changes,
        })


def _check_inventory_draft(inv):
    if inv.status != Document.Status.DRAFT:
        raise ValidationError({"detail": "Инвентаризация уже проведена.", "code": "already_posted"})


def inventory_fill(inv, *, only_nonzero=True, category_ids=None):
    """Добавить в документ товары склада (ещё не добавленные) с текущим учётным остатком."""
    from .models import InventoryLine, Stock

    with transaction.atomic():
        inv = _lock(inv)
        _check_inventory_draft(inv)
        qs = Stock.objects.filter(location=inv.location, product__is_active=True)
        if only_nonzero:
            qs = qs.exclude(quantity=0)
        if category_ids is not None:
            qs = qs.filter(product__category_id__in=category_ids)
        have = set(inv.lines.values_list("product_id", flat=True))
        new = [InventoryLine(document=inv, product_id=s.product_id, quantity_book=s.quantity) for s in qs if s.product_id not in have]
        InventoryLine.objects.bulk_create(new)
    return len(new)


def inventory_count(inv, product, *, quantity, op="add"):
    """Подсчёт: op=add — прибавить (скан), op=set — задать факт, quantity=None + op=set — «не посчитано»."""
    from .models import InventoryLine, Stock

    with transaction.atomic():
        inv = _lock(inv)
        _check_inventory_draft(inv)
        line = InventoryLine.objects.select_for_update().filter(document=inv, product=product).first()
        if line is None:
            book = Stock.objects.filter(location=inv.location, product=product).values_list("quantity", flat=True).first()
            line = InventoryLine.objects.create(document=inv, product=product, quantity_book=book or Decimal(0))
        if op == "add":
            line.quantity_counted = (line.quantity_counted or Decimal(0)) + quantity
        else:
            line.quantity_counted = quantity
        if line.quantity_counted is not None and line.quantity_counted < 0:
            raise ValidationError({"detail": "Фактическое количество не может быть меньше нуля."})
        line.counted_at = timezone.now() if line.quantity_counted is not None else None
        line.save(update_fields=["quantity_counted", "counted_at"])
    return line


def inventory_post(inv, user, *, confirm_changed=False):
    from .models import Inventory, InventoryLine, Stock

    with transaction.atomic():
        inv = _lock(inv)
        _check_inventory_draft(inv)
        if not inv.location.is_active:
            raise ValidationError({"detail": "Склад отключён.", "code": "inactive_location"})
        lines = list(inv.lines.select_related("product"))
        counted = [l for l in lines if l.quantity_counted is not None]
        if not counted and inv.mode == Inventory.Mode.PARTIAL:
            raise ValidationError({"detail": "Ничего не посчитано.", "code": "empty"})

        # Блокируем остатки склада и считаем расхождения от учёта на момент проведения
        Stock.objects.bulk_create(
            [Stock(brand=inv.brand, location=inv.location, product_id=l.product_id) for l in counted], ignore_conflicts=True
        )
        stock = {
            s.product_id: s
            for s in Stock.objects.select_for_update().filter(location=inv.location).order_by("product_id")
        }
        book = {pid: s.quantity for pid, s in stock.items()}

        changes = [
            {"product_id": l.product_id, "sku": l.product.sku, "name": l.product.name,
             "was": _fmt(l.quantity_book), "now": _fmt(book.get(l.product_id, Decimal(0)))}
            for l in counted if book.get(l.product_id, Decimal(0)) != l.quantity_book
        ]
        if changes and not confirm_changed:
            raise BookChanged(changes)

        by_product = {l.product_id: l for l in lines}
        if inv.mode == Inventory.Mode.FULL:
            # Всё, что числится на складе, но не посчитано, — фактически ноль
            for pid, q in book.items():
                line = by_product.get(pid)
                if q != 0 and (line is None or line.quantity_counted is None):
                    if line is None:
                        line = InventoryLine.objects.create(document=inv, product_id=pid, quantity_book=q, auto_added=True)
                        by_product[pid] = line
                    line.quantity_counted = Decimal(0)
                    counted.append(line)

        moves, updated = [], []
        for l in counted:
            now_book = book.get(l.product_id, Decimal(0))
            l.quantity_book_posted = now_book
            l.difference = l.quantity_counted - now_book
            updated.append(l)
            if l.difference:
                moves.append((inv.location_id, l.product_id, l.difference))
        InventoryLine.objects.bulk_update(updated, ["quantity_counted", "quantity_book_posted", "difference"])
        apply_moves(inv.brand, moves, doc_type=inv.DOC_TYPE, doc_id=inv.id, doc_number=inv.number, moved_at=inv.date)

        inv.status, inv.posted_at, inv.posted_by = Document.Status.POSTED, timezone.now(), user
        inv.save(update_fields=["status", "posted_at", "posted_by", "updated_at"])
    return inv


def inventory_unpost(inv):
    from .models import InventoryLine

    with transaction.atomic():
        inv = _lock(inv)
        if inv.status != Document.Status.POSTED:
            raise ValidationError({"detail": "Инвентаризация не проведена.", "code": "not_posted"})
        revert_moves(inv.brand, doc_type=inv.DOC_TYPE, doc_id=inv.id, doc_number=inv.number)
        InventoryLine.objects.filter(document=inv, auto_added=True).delete()
        inv.lines.update(quantity_book_posted=None, difference=None)
        inv.status, inv.posted_at, inv.posted_by = Document.Status.DRAFT, None, None
        inv.save(update_fields=["status", "posted_at", "posted_by", "updated_at"])
    return inv


# ---------- пополнение точки: источник подбирается по каждому товару ----------


def plan_replenishment(brand, destination, *, source=None):
    """План пополнения получателя до минимальных остатков.

    Нужно = минимум − остаток − уже в пути (штучные — целыми, с округлением вверх).
    Откуда берём (если source не задан), по каждому товару отдельно:
      1) склады с этим товаром — от большего остатка к меньшему; склад можно отдать до нуля;
      2) другие точки — оставляя у отправителя не меньше max(его минимум, 1).
    Один товар может прийти из нескольких мест. Что нигде не нашлось — в uncovered («нужно закупить»).
    """
    import math

    from apps.brands.models import Location

    from .models import Stock

    whole = {"pcs", "pack", "set"}
    short = [
        s for s in Stock.objects.filter(brand=brand, location=destination, min_quantity__gt=0, product__is_active=True)
        .select_related("product").order_by("product__name")
    ]
    pids = [s.product_id for s in short]
    transit = in_transit(brand, destination_ids=[destination.id], product_ids=pids)

    locations = {l.id: l for l in Location.objects.filter(brand=brand, is_active=True).exclude(id=destination.id)}
    if source is not None:
        locations = {source.id: source} if source.id in locations else {}
    stock = {}
    for s in Stock.objects.filter(brand=brand, location_id__in=locations, product_id__in=pids, quantity__gt=0):
        stock.setdefault(s.product_id, []).append(s)

    lines, uncovered = [], []
    for s in short:
        p = s.product
        on_way = transit.get((destination.id, p.id), Decimal(0))
        need = s.min_quantity - s.quantity - on_way
        if need <= 0:
            continue
        if p.unit in whole:
            need = Decimal(math.ceil(need))
        need = need.quantize(Decimal("0.001"))
        cands = []
        for st in stock.get(p.id, []):
            loc = locations[st.location_id]
            if loc.kind == "warehouse":
                spare = st.quantity
            else:
                spare = st.quantity - max(st.min_quantity, Decimal(1))
            if p.unit in whole:
                spare = Decimal(math.floor(spare))
            if spare > 0:
                # склады раньше точек, внутри — где больше
                cands.append((0 if loc.kind == "warehouse" else 1, -spare, loc.sort_order, loc, spare))
        cands.sort(key=lambda c: c[:3])
        left = need
        for *_, loc, spare in cands:
            if left <= 0:
                break
            take = min(left, spare).quantize(Decimal("0.001"))
            lines.append({"product": p, "source": loc, "quantity": take, "need": need, "have": s.quantity,
                          "min": s.min_quantity, "in_transit": on_way})
            left -= take
        if left > 0:
            uncovered.append({"product": p, "need": need, "missing": left.quantize(Decimal("0.001")), "have": s.quantity, "min": s.min_quantity, "in_transit": on_way})
    return lines, uncovered
