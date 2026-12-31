"""Выгрузки в Excel. Отчёты получают данные через те же представления, что и экран, — цифры совпадают."""

from django.db.models import Q, Sum
from django.utils.timezone import localtime

from apps.brands.models import Location
from apps.catalog import filters as cat_filters
from apps.catalog.models import Attribute, Category, Product
from apps.catalog.schema import descendant_ids
from apps.inventory.models import Inventory, Receipt, Stock, Transfer, WriteOff
from apps.reports import views as rv
from apps.sales.models import Sale

from .xlsx import Col, build_workbook, subtitle_now


def _paths(brand):
    cats = {c.id: c for c in Category.objects.filter(brand=brand)}

    def path(cid):
        names, cur, seen = [], cats.get(cid), set()
        while cur and cur.id not in seen:
            seen.add(cur.id)
            names.append(cur.name)
            cur = cats.get(cur.parent_id)
        return " / ".join(reversed(names))

    return {cid: path(cid) for cid in cats}


# ---------- товары: тот же формат, что шаблон импорта ----------


def product_columns(attrs):
    cols = [
        Col("Артикул", "sku"), Col("Штрихкод", "barcode"), Col("Наименование", "name", width=40),
        Col("Категория", "category", width=30), Col("Ед.", "unit"), Col("Цена", "price", "money"),
        Col("Описание", "description", width=30), Col("Активен", "is_active", "bool"), Col("Адрес на сайте", "slug"),
    ]
    for a in attrs:
        cols.append(Col(a.name, (lambda code: (lambda r: r["attributes"].get(code)))(a.code), "qty" if a.type == "number" else "text"))
    return cols


def products_workbook(brand, params, *, template=False, category_id=None):
    attrs = list(Attribute.objects.filter(brand=brand).order_by("sort_order", "name"))
    if category_id:
        from apps.catalog.schema import effective_schema

        cat = Category.objects.filter(brand=brand, pk=category_id).first()
        if cat:
            attrs = [i.attribute for i in effective_schema(cat)]
    cols = product_columns(attrs)
    paths = _paths(brand)
    rows = []
    if not template:
        qs = Product.objects.filter(brand=brand)
        qs = cat_filters.apply_base_filters(qs, params, brand)
        qs, fuzzy = cat_filters.apply_search(qs, params)
        qs = cat_filters.apply_attribute_filters(qs, params, brand)
        qs = cat_filters.apply_ordering(qs.annotate(stock_total=Sum("stocks__quantity")), params, fuzzy)
        cols.insert(6, Col("Остаток", "stock_total", "qty"))
        for p in qs.iterator(chunk_size=1000):
            rows.append({
                "sku": p.sku, "barcode": p.barcode, "name": p.name, "category": paths.get(p.category_id, ""),
                "unit": p.get_unit_display(), "price": p.price, "description": p.description, "is_active": p.is_active,
                "slug": p.slug, "attributes": p.attributes or {}, "stock_total": p.stock_total or 0,
            })
    ref = [
        ("Справочник", ["Категории (путь)", "Единицы"], [
            [path, unit] for path, unit in zip(
                sorted(paths.values()) + [""] * 8, ["шт", "кг", "г", "л", "м", "м²", "уп", "компл"] + [""] * len(paths)
            ) if path or unit
        ]),
        ("Характеристики", ["Колонка", "Тип", "Варианты"], [
            [a.name, a.get_type_display(), ", ".join(o.value for o in a.options.all())] for a in attrs
        ]),
    ]
    title = "Шаблон загрузки товаров" if template else "Товары"
    sub = ("Заполните строки ниже заголовков. Артикул и штрихкод можно не указывать — создадутся автоматически. "
           "Существующие товары сопоставляются по артикулу, затем по штрихкоду.") if template else subtitle_now(f"{len(rows)} товаров")
    if template:
        rows = [{"sku": "", "barcode": "", "name": "Пример: Кружка белая 350 мл", "category": next(iter(sorted(paths.values())), ""),
                 "unit": "шт", "price": "390", "description": "", "is_active": True, "slug": "", "attributes": {}}]
    return build_workbook(title, sub, cols, rows, sheet="Товары", extra_sheets=ref)


# ---------- остатки ----------


def stock_workbook(brand, params):
    locations = list(Location.objects.filter(brand=brand, is_active=True).order_by("sort_order", "name"))
    qs = Product.objects.filter(brand=brand, is_active=True).select_related("category")
    if (cat := params.get("category")) and cat.isdigit():
        qs = qs.filter(category_id__in=descendant_ids(brand, int(cat)))
    if q := (params.get("search") or "").strip():
        qs = qs.filter(Q(name__icontains=q) | Q(sku__icontains=q) | Q(barcode=q))
    stocks = {}
    for pid, lid, q, m in Stock.objects.filter(brand=brand, location__in=locations).values_list(
        "product_id", "location_id", "quantity", "min_quantity"
    ).iterator(chunk_size=5000):
        stocks.setdefault(pid, {})[lid] = (q, m)
    only_low, only_nonzero = params.get("only_low") == "true", params.get("only_nonzero") == "true"
    rows = []
    for p in qs.order_by("name").iterator(chunk_size=2000):
        st = stocks.get(p.id, {})
        if only_low and not any(m > 0 and q < m for q, m in st.values()):
            continue
        if only_nonzero and not any(q > 0 for q, _ in st.values()):
            continue
        row = {"sku": p.sku, "barcode": p.barcode, "name": p.name, "category": p.category.name, "unit": p.get_unit_display(),
               "total": sum((q for q, _ in st.values()), 0)}
        for l in locations:
            q, m = st.get(l.id, (0, 0))
            row[f"q{l.id}"] = q
            row[f"m{l.id}"] = m or None
        rows.append(row)
    cols = [Col("Артикул", "sku"), Col("Штрихкод", "barcode"), Col("Наименование", "name", width=40), Col("Категория", "category"), Col("Ед.", "unit")]
    for l in locations:
        cols.append(Col(l.name, f"q{l.id}", "qty"))
        cols.append(Col(f"{l.name} — мин.", f"m{l.id}", "qty"))
    cols.append(Col("Всего", "total", "qty"))
    return build_workbook("Остатки", subtitle_now(f"{len(rows)} товаров"), cols, rows, sheet="Остатки")


# ---------- документ ----------

DOC_MODELS = {"receipts": (Receipt, "Оприходование"), "writeoffs": (WriteOff, "Списание"),
              "transfers": (Transfer, "Перемещение"), "inventories": (Inventory, "Инвентаризация")}


def document_workbook(brand, kind, pk):
    if kind == "sales":
        doc = Sale.objects.select_related("location", "author").get(brand=brand, pk=pk)
        rows = [{"sku": l.product.sku, "barcode": l.product.barcode, "name": l.product.name, "unit": l.product.get_unit_display(),
                 "quantity": l.quantity, "price": l.price, "discount": l.discount + l.order_discount, "amount": l.amount}
                for l in doc.lines.select_related("product")]
        cols = [Col("Артикул", "sku"), Col("Штрихкод", "barcode"), Col("Наименование", "name", width=40), Col("Ед.", "unit"),
                Col("Количество", "quantity", "qty"), Col("Цена", "price", "money"), Col("Скидка", "discount", "money"), Col("Сумма", "amount", "money")]
        pays = ", ".join(f"{p.get_method_display()} {p.amount}" for p in doc.payments.all())
        sub = f"{doc.location.name} · итого {doc.total} · {pays}" + (f" · скидка: {doc.discount_reason}" if doc.discount_total else "")
        return build_workbook(f"Продажа {doc.number}", sub, cols, rows, sheet=doc.number), f"Продажа {doc.number}"
    model, title = DOC_MODELS[kind]
    doc = model.objects.get(brand=brand, pk=pk)
    lines = doc.lines.select_related("product")
    if kind == "inventories":
        rows = [{"sku": l.product.sku, "barcode": l.product.barcode, "name": l.product.name, "unit": l.product.get_unit_display(),
                 "book": l.quantity_book_posted if l.quantity_book_posted is not None else l.quantity_book,
                 "counted": l.quantity_counted, "diff": l.difference} for l in lines]
        cols = [Col("Артикул", "sku"), Col("Штрихкод", "barcode"), Col("Наименование", "name", width=40), Col("Ед.", "unit"),
                Col("Учёт", "book", "qty"), Col("Факт", "counted", "qty"), Col("Разница", "diff", "qty")]
        sub = f"{doc.location.name} · {doc.get_mode_display().lower()} · {doc.get_status_display().lower()}"
    elif kind == "transfers":
        rows = [{"sku": l.product.sku, "barcode": l.product.barcode, "name": l.product.name, "unit": l.product.get_unit_display(),
                 "quantity": l.quantity, "received": l.quantity_received, "diff": l.discrepancy} for l in lines]
        cols = [Col("Артикул", "sku"), Col("Штрихкод", "barcode"), Col("Наименование", "name", width=40), Col("Ед.", "unit"),
                Col("Отправлено", "quantity", "qty"), Col("Принято", "received", "qty"), Col("Расхождение", "diff", "qty")]
        sub = f"{doc.source.name} → {doc.destination.name} · {doc.get_status_display().lower()}"
    else:
        rows = [{"sku": l.product.sku, "barcode": l.product.barcode, "name": l.product.name, "unit": l.product.get_unit_display(),
                 "quantity": l.quantity, "price": l.product.price, "amount": l.quantity * l.product.price} for l in lines]
        cols = [Col("Артикул", "sku"), Col("Штрихкод", "barcode"), Col("Наименование", "name", width=40), Col("Ед.", "unit"),
                Col("Количество", "quantity", "qty"), Col("Цена", "price", "money"), Col("Сумма", "amount", "money")]
        sub = f"{doc.location.name} · {doc.get_status_display().lower()}"
    return build_workbook(f"{title} {doc.number}", sub, cols, rows, sheet=doc.number), f"{title} {doc.number}"


# ---------- журнал продаж ----------


def sales_workbook(brand, params):
    from apps.sales.views import _filter_docs

    qs = _filter_docs(Sale.objects.filter(brand=brand), params).select_related("location", "author").prefetch_related("payments").order_by("-date")
    rows = []
    for s in qs[:20000]:
        rows.append({
            "number": s.number, "date": localtime(s.date).strftime("%d.%m.%Y %H:%M") if s.date else "",
            "location": s.location.name, "seller": (s.author.get_full_name() or s.author.username) if s.author else "",
            "status": "проведена" if s.status == "posted" else "отменена", "payment": s.get_payment_method_display(),
            "payments": ", ".join(f"{p.get_method_display()} {p.amount}" for p in s.payments.all()),
            "subtotal": s.subtotal, "discount": s.discount_total, "total": s.total, "reason": s.discount_reason, "comment": s.comment,
        })
    cols = [Col("Чек", "number"), Col("Дата", "date"), Col("Точка", "location"), Col("Продавец", "seller"), Col("Статус", "status"),
            Col("Оплата", "payment"), Col("Оплаты", "payments", width=30), Col("Без скидки", "subtotal", "money"),
            Col("Скидка", "discount", "money"), Col("Итого", "total", "money"), Col("Причина скидки", "reason", width=24),
            Col("Комментарий", "comment", width=30)]
    return build_workbook("Продажи", subtitle_now(f"{len(rows)} чеков"), cols, rows, sheet="Продажи")


# ---------- отчёты (через те же представления) ----------


def report_workbook(request, brand_slug, slug):
    views = {
        "sales": rv.SalesReportView, "discounts": rv.DiscountsReportView, "turnover": rv.TurnoverView,
        "stock-value": rv.StockValueView, "low-stock": rv.LowStockView, "in-transit": rv.InTransitView,
        "transfer-discrepancies": rv.TransferDiscrepanciesView, "inventory-results": rv.InventoryResultsView,
        "purchase": rv.PurchaseNeedsView,
    }
    req = request._request
    req.GET = req.GET.copy()
    req.GET["all"] = "1"
    resp = views[slug].as_view()(req, brand=brand_slug)
    if resp.status_code != 200:
        return None, None
    d = resp.data
    period = f"{d['date_from']} — {d['date_to']}" if "date_from" in d else ""
    sub = subtitle_now(period)
    if slug == "sales":
        cols = [Col("Группа", "label", width=34), Col("Чеков", "checks", "int"), Col("Кол-во", "quantity", "qty"), Col("Продажи", "revenue", "money"),
                Col("Скидки", "discount", "money"), Col("Возвраты", "returns", "money"), Col("Чистая выручка", "net", "money")]
        return build_workbook("Продажи", sub + f" · группировка: {d['group_by']}", cols, d["rows"]), "Отчёт продажи"
    if slug == "discounts":
        cols = [Col("Чек", "number"), Col("Дата", lambda r: (r["date"] or "")[:16].replace("T", " ")), Col("Точка", "location"),
                Col("Продавец", "seller"), Col("Без скидки", "subtotal", "money"), Col("Скидка", "discount", "money"),
                Col("%", "percent", "qty"), Col("Причина", "reason", width=24), Col("Комментарий", "comment", width=30)]
        return build_workbook("Скидки", sub, cols, d["sales"], extra_sheets=[
            ("По причинам", ["Причина", "Чеков", "Скидка", "%"], [[r["label"], r["checks"], float(r["discount"]), float(r["share"])] for r in d["by_reason"]]),
            ("По продавцам", ["Продавец", "Чеков", "Скидка", "%"], [[r["label"], r["checks"], float(r["discount"]), float(r["share"])] for r in d["by_seller"]]),
        ]), "Отчёт скидки"
    if slug == "turnover":
        cols = [Col("Артикул", "sku"), Col("Наименование", "name", width=40), Col("Категория", "category"), Col("Ед.", "unit_display"),
                Col("На начало", "opening", "qty"), Col("Приход", "in", "qty"), Col("Расход", "out", "qty"), Col("На конец", "closing", "qty")]
        return build_workbook("Оборотная ведомость", sub, cols, d["rows"]), "Оборотная ведомость"
    if slug == "stock-value":
        cols = [Col("Склад / точка", "location", width=30), Col("Позиций", "positions", "int"), Col("Кол-во", "quantity", "qty"), Col("Стоимость", "value", "money")]
        return build_workbook("Стоимость остатков", sub, cols, d["by_location"], extra_sheets=[
            ("По категориям", ["Категория", "Позиций", "Кол-во", "Стоимость"],
             [[r["category"], r["positions"], float(r["quantity"]), float(r["value"])] for r in d["by_category"]]),
        ]), "Стоимость остатков"
    if slug == "purchase":
        cols = [Col("Артикул", "sku"), Col("Штрихкод", "barcode"), Col("Наименование", "name", width=40), Col("Категория", "category"),
                Col("Ед.", "unit_display"), Col(f"Продано за {d['days']} дн.", "sold", "qty"), Col("В день", "per_day", "qty"),
                Col("На складах", "warehouses", "qty"), Col("На точках", "stores", "qty"), Col("В пути", "in_transit", "qty"),
                Col("Хватит, дней", "days_left", "int"), Col("Заказать", "order", "qty")]
        return build_workbook("Заказ поставщику", sub + f" · запас на {d['cover']} дн. · склад-получатель: {d['warehouse_name'] or '—'}",
                              cols, d["rows"]), "Заказ поставщику"
    if slug == "low-stock":
        cols = [Col("Склад / точка", "location"), Col("Артикул", "sku"), Col("Наименование", "name", width=40), Col("Остаток", "quantity", "qty"),
                Col("Минимум", "min_quantity", "qty"), Col("Не хватает", "need", "qty"), Col("В пути", "in_transit", "qty")]
        return build_workbook("Ниже минимума", sub, cols, d["rows"]), "Ниже минимума"
    if slug == "in-transit":
        cols = [Col("Перемещение", "number"), Col("Откуда", "source"), Col("Куда", "destination"), Col("Дней в пути", "days", "int"),
                Col("Артикул", "sku"), Col("Наименование", "name", width=40), Col("Кол-во", "quantity", "qty"), Col("Стоимость", "value", "money")]
        return build_workbook("Товары в пути", sub, cols, d["rows"]), "Товары в пути"
    if slug == "transfer-discrepancies":
        cols = [Col("Перемещение", "number"), Col("Откуда", "source"), Col("Куда", "destination"), Col("Принял", "received_by"),
                Col("Артикул", "sku"), Col("Наименование", "name", width=40), Col("Отправлено", "sent", "qty"), Col("Принято", "received", "qty"),
                Col("Недостача", "diff", "qty"), Col("Сумма", "value", "money")]
        return build_workbook("Расхождения перемещений", sub, cols, d["rows"]), "Расхождения перемещений"
    cols = [Col("Документ", "number"), Col("Склад", "location"), Col("Вид", "mode"), Col("Позиций", "lines", "int"),
            Col("С расхождением", "diff_lines", "int"), Col("Излишки", "surplus", "money"), Col("Недостачи", "shortage", "money")]
    return build_workbook("Результаты инвентаризаций", sub, cols, d["rows"]), "Результаты инвентаризаций"
