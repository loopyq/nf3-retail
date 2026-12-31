"""Импорт из Excel: товары, оприходование (поступление), факт инвентаризации.

Каждый импорт работает в два шага на одном и том же разборе файла:
  plan = Importer(brand, rows, ...).plan()   — проверка без изменений (предпросмотр);
  Importer(...).commit(plan, user)           — запись корректных строк одной транзакцией.
"""

from collections import defaultdict
from decimal import Decimal

from django.db import transaction
from rest_framework.exceptions import ValidationError as DRFValidationError
from simple_history.utils import bulk_create_with_history, bulk_update_with_history

from apps.catalog.codes import ean13_check_digit, slugify_ru, sku_prefix
from apps.catalog.models import Attribute, Category, Product
from apps.catalog.schema import effective_schema, validate_attributes
from apps.inventory import services as inv
from apps.inventory.models import DocumentSequence, Inventory, InventoryLine, Receipt, ReceiptLine, Stock

from .xlsx import cell_decimal, cell_str, norm

ALIASES = {
    "sku": {"артикул", "sku", "код товара", "арт."},
    "barcode": {"штрихкод", "штрих-код", "barcode", "ean", "ean-13"},
    "name": {"наименование", "название", "товар", "name"},
    "category": {"категория", "category", "категория (путь)"},
    "unit": {"ед.", "ед", "единица", "ед. изм.", "единица измерения", "unit"},
    "price": {"цена", "цена продажи", "price", "цена, ₽", "цена, руб."},
    "description": {"описание", "description"},
    "is_active": {"активен", "active", "в продаже"},
    "slug": {"адрес на сайте", "слаг", "slug"},
    "quantity": {"количество", "кол-во", "qty", "quantity"},
    "counted": {"факт", "фактическое количество", "посчитано", "количество"},
}
UNITS = {"шт": "pcs", "кг": "kg", "г": "g", "л": "l", "м": "m", "м2": "m2", "м²": "m2", "уп": "pack", "компл": "set"}
UNITS.update({v: v for v in Product.Unit.values})
WHOLE = {"pcs", "pack", "set"}
TRUE = {"да", "1", "true", "yes", "+", "активен"}
FALSE = {"нет", "0", "false", "no", "-", "отключен", "отключён"}


def known_headers(extra=()):
    out = set()
    for v in ALIASES.values():
        out |= v
    return out | {norm(x) for x in extra}


def pick(row, field):
    for h in ALIASES[field]:
        if h in row:
            return row[h]
    return None


def has_col(header, field):
    return any(h in header for h in ALIASES[field])


class Plan:
    def __init__(self):
        self.ok = []  # подготовленные строки
        self.errors = []  # {row, message}
        self.warnings = []
        self.counts = defaultdict(int)

    def error(self, row, msg):
        self.errors.append({"row": row, "message": msg})

    def payload(self, preview_rows):
        return {
            "counts": dict(self.counts),
            "errors": self.errors[:500],
            "errors_total": len(self.errors),
            "warnings": self.warnings[:50],
            "preview": preview_rows[:50],
            "valid": len(self.ok),
        }


class ProductLookup:
    def __init__(self, brand):
        self.by_sku = {}
        self.by_barcode = {}
        for p in Product.objects.filter(brand=brand):
            self.by_sku[p.sku.lower()] = p
            if p.barcode:
                self.by_barcode[p.barcode] = p

    def find(self, sku, barcode):
        if sku and sku.lower() in self.by_sku:
            return self.by_sku[sku.lower()]
        if barcode and barcode in self.by_barcode:
            return self.by_barcode[barcode]
        return None


# ---------- товары ----------


class ProductImporter:
    def __init__(self, brand, header, rows, *, create_categories=False):
        self.brand, self.header, self.rows = brand, header, rows
        self.create_categories = create_categories
        self.lookup = ProductLookup(brand)
        cats = list(Category.objects.filter(brand=brand))
        self.cat_by_id = {c.id: c for c in cats}
        self.cat_by_path, by_name = {}, defaultdict(list)
        for c in cats:
            self.cat_by_path[self._path(c).lower()] = c
            by_name[c.name.lower()].append(c)
        self.cat_by_name = {k: v[0] for k, v in by_name.items() if len(v) == 1}
        self.ambiguous = {k for k, v in by_name.items() if len(v) > 1}
        self.attrs = {}
        for a in Attribute.objects.filter(brand=brand).prefetch_related("options"):
            self.attrs[norm(a.name)] = a
            self.attrs[norm(a.code)] = a
        self.attr_cols = [h for h in header if h in self.attrs]
        self._schemas = {}

    def _path(self, c):
        names, cur, seen = [], c, set()
        while cur and cur.id not in seen:
            seen.add(cur.id)
            names.append(cur.name)
            cur = self.cat_by_id.get(cur.parent_id)
        return " / ".join(reversed(names))

    def _category(self, raw, rownum, plan):
        text = cell_str(raw)
        if not text:
            return None
        key = " / ".join(p.strip() for p in text.split("/")).lower()
        if key in self.cat_by_path:
            return self.cat_by_path[key]
        if "/" not in text:
            if key in self.ambiguous:
                plan.error(rownum, f"Категорий «{text}» несколько — укажите путь, например «Посуда / {text}».")
                return False
            if key in self.cat_by_name:
                return self.cat_by_name[key]
        if self.create_categories:
            return ("new", " / ".join(p.strip() for p in text.split("/")))
        plan.error(rownum, f"Категория «{text}» не найдена. Создайте её или включите «создавать категории».")
        return False

    def _schema(self, category):
        if category.id not in self._schemas:
            self._schemas[category.id] = effective_schema(category)
        return self._schemas[category.id]

    def plan(self):
        plan = Plan()
        if not has_col(self.header, "name") and not has_col(self.header, "sku") and not has_col(self.header, "barcode"):
            plan.error(0, "Нужна колонка «Наименование» или «Артикул»/«Штрихкод».")
            return plan, []
        preview, seen = [], {}
        for rownum, row in self.rows:
            sku, barcode = cell_str(pick(row, "sku")), cell_str(pick(row, "barcode"))
            name = cell_str(pick(row, "name"))
            existing = self.lookup.find(sku, barcode)
            key = (sku or "").lower() or barcode or f"row{rownum}"
            if key in seen:
                plan.error(rownum, f"Товар повторяется — уже был в строке {seen[key]}.")
                continue
            seen[key] = rownum
            if existing is None and not name:
                plan.error(rownum, "Для нового товара нужно наименование.")
                continue
            cat = self._category(pick(row, "category"), rownum, plan)
            if cat is False:
                continue
            if existing is None and cat is None:
                plan.error(rownum, "Для нового товара нужна категория.")
                continue
            data = {}
            if name:
                data["name"] = name[:300]
            if barcode and (existing is None or barcode != existing.barcode):
                other = self.lookup.by_barcode.get(barcode)
                if other and other is not existing:
                    plan.error(rownum, f"Штрихкод {barcode} уже у товара {other.sku}.")
                    continue
                data["barcode"] = barcode
            if sku and existing is None:
                data["sku"] = sku[:64]
            unit_raw = cell_str(pick(row, "unit")).lower().rstrip(".")
            if unit_raw:
                if unit_raw not in UNITS:
                    plan.error(rownum, f"Неизвестная единица «{unit_raw}». Допустимо: шт, кг, г, л, м, м², уп, компл.")
                    continue
                data["unit"] = UNITS[unit_raw]
            if has_col(self.header, "price") and pick(row, "price") not in (None, ""):
                try:
                    price = cell_decimal(pick(row, "price"))
                except ValueError:
                    plan.error(rownum, "Цена — не число.")
                    continue
                if price is not None and price < 0:
                    plan.error(rownum, "Цена меньше нуля.")
                    continue
                data["price"] = price.quantize(Decimal("0.01"))
            if has_col(self.header, "description") and pick(row, "description") is not None:
                data["description"] = cell_str(pick(row, "description"))
            act = cell_str(pick(row, "is_active")).lower()
            if act:
                if act not in TRUE | FALSE:
                    plan.error(rownum, "«Активен» — да или нет.")
                    continue
                data["is_active"] = act in TRUE
            slug = cell_str(pick(row, "slug")).lower()
            if slug:
                data["slug"] = slug
            # характеристики: только заполненные ячейки, поверх существующих значений
            attrs_in = {}
            for h in self.attr_cols:
                v = row.get(h)
                if v is not None and cell_str(v) != "":
                    attrs_in[self.attrs[h].code] = v if not isinstance(v, str) else v.strip()
            target_cat = cat if cat is not None else existing.category
            if isinstance(target_cat, tuple):  # новая категория — без схемы характеристик
                if attrs_in:
                    plan.warnings.append(f"Строка {rownum}: категория будет создана без характеристик — значения характеристик пропущены.")
                attrs = {}
            else:
                merged = {**(existing.attributes if existing else {}), **attrs_in}
                try:
                    attrs = validate_attributes(target_cat, merged, self._schema(target_cat))
                except DRFValidationError as e:
                    detail = e.detail.get("attributes", {}) if isinstance(e.detail, dict) else {}
                    names = {a.code: a.name for a in self.attrs.values()}
                    msg = "; ".join(f"{names.get(k, k)}: {v}" for k, v in (detail.items() if isinstance(detail, dict) else []))
                    plan.error(rownum, f"Характеристики — {msg or 'неверные значения'}.")
                    continue
            if existing is None or attrs_in or (cat is not None and cat != existing.category):
                data["attributes"] = attrs
            if existing is not None:
                # оставляем только реально изменившиеся поля: повторная загрузка выгрузки не плодит «изменений»
                data = {k: v for k, v in data.items() if getattr(existing, k) != v}
                if cat is not None and not isinstance(cat, tuple) and cat == existing.category:
                    cat = None
                if not data and cat is None:
                    plan.counts["unchanged"] += 1
                    continue
            plan.ok.append({"row": rownum, "existing": existing, "category": cat, "data": data})
            kind = "update" if existing else "create"
            plan.counts[kind] += 1
            preview.append({
                "row": rownum, "action": kind, "sku": existing.sku if existing else (sku or "авто"),
                "name": data.get("name") or (existing.name if existing else ""),
                "category": cat[1] if isinstance(cat, tuple) else (self._path(cat) if cat else self._path(existing.category)),
                "price": str(data["price"]) if "price" in data else (str(existing.price) if existing else "0.00"),
            })
        new_cats = {c[1] for x in plan.ok if isinstance(x["category"], tuple) for c in [x["category"]]}
        if new_cats:
            plan.counts["new_categories"] = len(new_cats)
        return plan, preview

    def _ensure_category(self, path):
        parent = None
        acc = []
        for part in path.split(" / "):
            acc.append(part)
            key = " / ".join(acc).lower()
            c = self.cat_by_path.get(key)
            if c is None:
                taken = set(Category.objects.filter(brand=self.brand).values_list("slug", flat=True))
                base, slug, n = slugify_ru(part), slugify_ru(part), 2
                while slug in taken:
                    slug, n = f"{base}-{n}", n + 1
                c = Category.objects.create(brand=self.brand, name=part, parent=parent, slug=slug)
                self.cat_by_id[c.id] = c
                self.cat_by_path[key] = c
            parent = c
        return parent

    @transaction.atomic
    def commit(self, plan, user):
        brand = self.brand
        products = list(Product.objects.filter(brand=brand).only("sku", "barcode", "slug"))
        taken_sku = {p.sku.lower() for p in products}
        taken_bar = {p.barcode for p in products if p.barcode}
        taken_slug = {p.slug for p in products if p.slug}
        seq_sku, _ = DocumentSequence.objects.select_for_update().get_or_create(brand=brand, doc_type="sku")
        seq_bar, _ = DocumentSequence.objects.select_for_update().get_or_create(brand=brand, doc_type="barcode")
        prefix = sku_prefix(brand)

        def new_sku():
            while True:
                seq_sku.last_number += 1
                s = f"{prefix}{seq_sku.last_number:06d}"
                if s.lower() not in taken_sku:
                    taken_sku.add(s.lower())
                    return s

        def new_barcode():
            while True:
                seq_bar.last_number += 1
                d12 = f"200{seq_bar.last_number:09d}"
                code = d12 + ean13_check_digit(d12)
                if code not in taken_bar:
                    taken_bar.add(code)
                    return code

        def new_slug(name, wanted=None):
            base = wanted or slugify_ru(name)
            slug, n = base, 2
            while slug in taken_slug:
                slug, n = f"{base}-{n}", n + 1
            taken_slug.add(slug)
            return slug

        from django.utils import timezone

        now = timezone.now()
        create, update, fields = [], [], set()
        for item in plan.ok:
            cat = item["category"]
            if isinstance(cat, tuple):
                cat = self._ensure_category(cat[1])
            d = dict(item["data"])
            p = item["existing"]
            if p is None:
                p = Product(brand=brand, category=cat, created_by=user, updated_by=user, **{k: v for k, v in d.items() if k != "slug"})
                p.sku = d.get("sku") or new_sku()
                taken_sku.add(p.sku.lower())
                p.barcode = d.get("barcode") or new_barcode()
                p.slug = new_slug(p.name, d.get("slug"))
                create.append(p)
            else:
                if cat is not None and cat != p.category:
                    p.category = cat
                    fields.add("category")
                if "slug" in d and d["slug"] != p.slug:
                    taken_slug.discard(p.slug)
                    p.slug = new_slug(p.name, d.pop("slug"))
                    fields.add("slug")
                d.pop("slug", None)
                for k, v in d.items():
                    setattr(p, k, v)
                    fields.add(k)
                p.updated_by, p.updated_at = user, now  # bulk_update не трогает auto_now
                update.append(p)
        seq_sku.save(update_fields=["last_number"])
        seq_bar.save(update_fields=["last_number"])
        if create:
            bulk_create_with_history(create, Product, batch_size=500, default_user=user)
        if update:
            bulk_update_with_history(update, Product, sorted(fields | {"updated_by", "updated_at"}), batch_size=500, default_user=user)
        return {"created": len(create), "updated": len(update)}


# ---------- поступление (оприходование) и инвентаризация ----------


class QuantityImporter:
    """Строки «товар + количество». field: quantity (поступление) или counted (инвентаризация)."""

    def __init__(self, brand, header, rows, *, field):
        self.brand, self.header, self.rows, self.field = brand, header, rows, field
        self.lookup = ProductLookup(brand)

    def plan(self):
        plan, preview = Plan(), []
        if not has_col(self.header, self.field):
            plan.error(0, "Нужна колонка «Количество»." if self.field == "quantity" else "Нужна колонка «Факт».")
            return plan, []
        totals, first_row = {}, {}
        for rownum, row in self.rows:
            sku, barcode = cell_str(pick(row, "sku")), cell_str(pick(row, "barcode"))
            raw = pick(row, self.field)
            if raw is None or cell_str(raw) == "":
                if self.field == "counted":
                    continue  # непосчитанная строка шаблона — пропускаем
                plan.error(rownum, "Не указано количество.")
                continue
            p = self.lookup.find(sku, barcode)
            if p is None:
                plan.error(rownum, f"Товар не найден: {sku or barcode or 'нет артикула и штрихкода'}.")
                continue
            if not p.is_active:
                plan.error(rownum, f"Товар {p.sku} отключён.")
                continue
            try:
                q = cell_decimal(raw)
            except ValueError:
                plan.error(rownum, "Количество — не число.")
                continue
            if q is None or q < 0 or (self.field == "quantity" and q == 0):
                plan.error(rownum, "Количество должно быть больше нуля." if self.field == "quantity" else "Факт не может быть меньше нуля.")
                continue
            if p.unit in WHOLE and q != q.to_integral_value():
                plan.error(rownum, f"Для «{p.get_unit_display()}» количество должно быть целым.")
                continue
            q = q.quantize(Decimal("0.001"))
            if p.id in totals:
                if self.field == "counted":
                    plan.error(rownum, f"Товар {p.sku} уже был в строке {first_row[p.id]} — факт указывается один раз.")
                    continue
                totals[p.id] = (p, totals[p.id][1] + q)  # поступление: повторы складываем
                plan.warnings.append(f"Строка {rownum}: {p.sku} повторяется — количество сложено со строкой {first_row[p.id]}.")
                continue
            totals[p.id] = (p, q)
            first_row[p.id] = rownum
        for pid, (p, q) in totals.items():
            plan.ok.append({"product": p, "quantity": q})
            preview.append({"row": first_row[pid], "sku": p.sku, "name": p.name, "quantity": str(q), "unit": p.get_unit_display()})
        plan.counts["lines"] = len(totals)
        plan.counts["quantity"] = str(sum((q for _, q in totals.values()), Decimal(0)))
        return plan, preview

    @transaction.atomic
    def commit_receipt(self, plan, user, location, comment=""):
        doc = Receipt.objects.create(
            brand=self.brand, number=inv.next_number(self.brand, Receipt), location=location, author=user,
            comment=comment or "Загружено из Excel",
        )
        ReceiptLine.objects.bulk_create(ReceiptLine(document=doc, product=x["product"], quantity=x["quantity"]) for x in plan.ok)
        return {"document": doc.id, "number": doc.number, "lines": len(plan.ok)}

    @transaction.atomic
    def commit_inventory(self, plan, inventory):
        from django.utils import timezone

        doc = Inventory.objects.select_for_update().get(pk=inventory.pk)
        if doc.status != "draft":
            raise DRFValidationError({"detail": "Инвентаризация уже проведена."})
        lines = {l.product_id: l for l in InventoryLine.objects.filter(document=doc)}
        book = dict(Stock.objects.filter(location=doc.location).values_list("product_id", "quantity"))
        now = timezone.now()
        new, upd = [], []
        for x in plan.ok:
            l = lines.get(x["product"].id)
            if l is None:
                new.append(InventoryLine(document=doc, product=x["product"], quantity_book=book.get(x["product"].id, Decimal(0)),
                                         quantity_counted=x["quantity"], counted_at=now))
            else:
                l.quantity_counted, l.counted_at = x["quantity"], now
                upd.append(l)
        InventoryLine.objects.bulk_create(new)
        InventoryLine.objects.bulk_update(upd, ["quantity_counted", "counted_at"])
        doc.save(update_fields=["updated_at"])
        return {"document": doc.id, "number": doc.number, "added": len(new), "updated": len(upd)}
