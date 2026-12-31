"""Схема характеристик категории и проверка значений товара.

Характеристики наследуются: у подкатегории действуют характеристики всех её предков и её собственные.
Значения хранятся в Product.attributes как {code: value}:
  string → str, number → int/float, bool → true/false, choice → строка из списка вариантов.
"""

from dataclasses import dataclass
from decimal import Decimal, InvalidOperation

from rest_framework.exceptions import ValidationError

from .models import Attribute, Category, CategoryAttribute


def ancestors(category: Category) -> list[Category]:
    """Цепочка от корня до самой категории."""
    by_id = {c.id: c for c in Category.objects.filter(brand_id=category.brand_id).only("id", "name", "parent_id")}
    chain, cur, seen = [], by_id.get(category.id, category), set()
    while cur is not None and cur.id not in seen:
        seen.add(cur.id)
        chain.append(cur)
        cur = by_id.get(cur.parent_id)
    return list(reversed(chain))


def descendant_ids(brand, category_id: int) -> list[int]:
    children: dict[int | None, list[int]] = {}
    for cid, pid in Category.objects.filter(brand=brand).values_list("id", "parent_id"):
        children.setdefault(pid, []).append(cid)
    out, stack = [], [category_id]
    while stack:
        cid = stack.pop()
        out.append(cid)
        stack.extend(children.get(cid, []))
    return out


def category_path(category: Category) -> str:
    return " / ".join(c.name for c in ancestors(category))


@dataclass
class SchemaItem:
    attribute: Attribute
    is_required: bool
    inherited_from: Category | None  # None — характеристика задана у самой категории


def effective_schema(category: Category) -> list[SchemaItem]:
    chain = ancestors(category)
    links = (
        CategoryAttribute.objects.filter(category__in=[c.id for c in chain])
        .select_related("attribute")
        .prefetch_related("attribute__options")
    )
    by_cat: dict[int, list[CategoryAttribute]] = {}
    for link in links:
        by_cat.setdefault(link.category_id, []).append(link)
    items: dict[int, SchemaItem] = {}
    for c in chain:
        for link in sorted(by_cat.get(c.id, []), key=lambda x: (x.sort_order, x.id)):
            # Ниже по дереву можно сделать унаследованную характеристику обязательной, но не наоборот
            prev = items.get(link.attribute_id)
            required = link.is_required or (prev.is_required if prev else False)
            items[link.attribute_id] = SchemaItem(
                link.attribute, required, prev.inherited_from if prev else (None if c.id == category.id else c)
            )
    return list(items.values())


def _clean_value(attr: Attribute, value):
    t = attr.type
    if t == Attribute.Type.STRING:
        return str(value).strip()
    if t == Attribute.Type.NUMBER:
        if isinstance(value, bool):
            raise ValueError
        try:
            d = Decimal(str(value).replace(",", ".").replace(" ", ""))
        except InvalidOperation:
            raise ValueError
        if not d.is_finite():
            raise ValueError
        return int(d) if d == d.to_integral_value() else float(d)
    if t == Attribute.Type.BOOL:
        if isinstance(value, bool):
            return value
        s = str(value).strip().lower()
        if s in ("1", "true", "да", "yes", "+"):
            return True
        if s in ("0", "false", "нет", "no", "-"):
            return False
        raise ValueError
    if t == Attribute.Type.CHOICE:
        s = str(value).strip()
        allowed = {o.value for o in attr.options.all()}
        if s not in allowed:
            raise ValueError
        return s
    raise ValueError


ERRORS = {
    Attribute.Type.NUMBER: "Нужно число.",
    Attribute.Type.BOOL: "Нужно «да» или «нет».",
    Attribute.Type.CHOICE: "Выберите значение из списка.",
    Attribute.Type.STRING: "Неверное значение.",
}


def validate_attributes(category: Category, data, schema_items=None) -> dict:
    """Возвращает очищенный словарь или бросает ValidationError({"attributes": {code: msg}})."""
    if data is None:
        data = {}
    if not isinstance(data, dict):
        raise ValidationError({"attributes": "Ожидается объект {код: значение}."})
    # Значения характеристик, которых нет в схеме категории (убрали из категории, сменили категорию),
    # отбрасываются: иначе товар со старыми данными нельзя было бы сохранить.
    schema = {i.attribute.code: i for i in (schema_items if schema_items is not None else effective_schema(category))}
    errors, clean = {}, {}
    for code, item in schema.items():
        raw = data.get(code)
        empty = raw is None or (isinstance(raw, str) and raw.strip() == "")
        if empty:
            if item.is_required:
                errors[code] = "Обязательная характеристика."
            continue
        try:
            v = _clean_value(item.attribute, raw)
        except ValueError:
            errors[code] = ERRORS[item.attribute.type]
            continue
        if v == "" and item.is_required:
            errors[code] = "Обязательная характеристика."
        elif v != "":
            clean[code] = v
    if errors:
        raise ValidationError({"attributes": errors})
    return clean
