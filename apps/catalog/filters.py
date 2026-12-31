"""Фильтры каталога и фасеты.

Параметры запроса списка товаров:
  search            — по наименованию, артикулу, штрихкоду (подстрока; при пустом результате — похожие по наименованию)
  category          — категория вместе с подкатегориями
  price_min/max     — диапазон цены
  is_active         — true/false
  a.<код>=v         — характеристика: для choice/string можно несколько значений (повтор параметра);
  a.<код>__gte/lte  — диапазон для числовой характеристики
  ordering          — name, sku, price, updated_at (с «-» — по убыванию)
"""

import re
from decimal import Decimal, InvalidOperation

from django.contrib.postgres.search import TrigramSimilarity
from django.db.models import Count, F, FloatField, Max, Min, Q
from django.db.models.fields.json import KeyTextTransform
from django.db.models.functions import Cast

from .models import Attribute
from .schema import descendant_ids

CODE_RE = re.compile(r"^[a-z][a-z0-9_]*$")
ORDERING = {"name", "-name", "sku", "-sku", "price", "-price", "updated_at", "-updated_at", "stock_total", "-stock_total"}
TRUE = {"1", "true", "да", "yes"}


def _decimal(v):
    try:
        return Decimal(str(v).replace(",", "."))
    except InvalidOperation:
        return None


def apply_base_filters(qs, params, brand):
    """Всё, кроме характеристик (по этой выборке считаются фасеты)."""
    cat = params.get("category")
    if cat and cat.isdigit():
        qs = qs.filter(category_id__in=descendant_ids(brand, int(cat)))
    if (v := _decimal(params.get("price_min"))) is not None:
        qs = qs.filter(price__gte=v)
    if (v := _decimal(params.get("price_max"))) is not None:
        qs = qs.filter(price__lte=v)
    if params.get("is_active") in ("true", "false"):
        qs = qs.filter(is_active=params["is_active"] == "true")
    return qs


def apply_search(qs, params):
    q = (params.get("search") or "").strip()
    if not q:
        return qs, False
    exact = qs.filter(Q(name__icontains=q) | Q(sku__icontains=q) | Q(barcode=q))
    if exact.exists():
        return exact, False
    # Ничего не нашли — ищем похожие наименования (опечатки, другой порядок слов)
    fuzzy = (
        qs.annotate(sim=TrigramSimilarity("name", q)).filter(sim__gt=0.2).order_by("-sim")
    )
    return fuzzy, True


def apply_attribute_filters(qs, params, brand):
    attrs = {a.code: a for a in Attribute.objects.filter(brand=brand)}
    for key in params.keys():
        if not key.startswith("a."):
            continue
        code, _, op = key[2:].partition("__")
        attr = attrs.get(code)
        if attr is None or not CODE_RE.match(code):
            continue
        values = [v for v in params.getlist(key) if v != ""]
        if not values:
            continue
        lookup = f"attributes__{code}"
        if attr.type == Attribute.Type.NUMBER:
            num = _decimal(values[0])
            if num is None:
                continue
            num = float(num)
            if op == "gte":
                qs = qs.filter(**{f"{lookup}__gte": num})
            elif op == "lte":
                qs = qs.filter(**{f"{lookup}__lte": num})
            else:
                qs = qs.filter(**{lookup: num})
        elif attr.type == Attribute.Type.BOOL:
            qs = qs.filter(**{lookup: values[0].lower() in TRUE})
        else:
            qs = qs.filter(**{f"{lookup}__in": values})
    return qs


def apply_ordering(qs, params, fuzzy):
    o = params.get("ordering")
    if o in ORDERING:
        if o.lstrip("-") == "stock_total":
            f = F("stock_total")
            return qs.order_by(f.desc(nulls_last=True) if o.startswith("-") else f.asc(nulls_first=True), "id")
        return qs.order_by(o, "id")
    return qs if fuzzy else qs.order_by("name", "id")


def facets(qs, schema):
    """Значения для панели фильтров: варианты с количеством, диапазоны чисел."""
    out = []
    for item in schema:
        a = item.attribute
        if not a.is_filterable or a.type == Attribute.Type.STRING:
            continue
        key = KeyTextTransform(a.code, "attributes")
        entry = {"code": a.code, "name": a.name, "type": a.type, "unit": a.unit}
        if a.type == Attribute.Type.NUMBER:
            agg = qs.annotate(v=Cast(key, FloatField())).exclude(v=None).aggregate(min=Min("v"), max=Max("v"))
            if agg["min"] is None:
                continue
            entry.update(agg)
        else:
            counts = dict(
                qs.annotate(v=key).exclude(v=None).values("v").annotate(n=Count("id")).values_list("v", "n")
            )
            if not counts:
                continue
            if a.type == Attribute.Type.CHOICE:
                order = [o.value for o in a.options.all()]
                entry["values"] = [{"value": v, "count": counts[v]} for v in order if v in counts]
            else:
                entry["values"] = [
                    {"value": v, "count": counts[k]} for v, k in (("true", "true"), ("false", "false")) if k in counts
                ]
        out.append(entry)
    return out
