"""Автоматические коды товаров и слаги.

- Артикул: <префикс бренда><номер 6 цифр>, сквозной счётчик бренда; занятые вручную номера пропускаются.
- Штрихкод: EAN-13 из диапазона «200…» (внутренние коды магазина) + контрольная цифра.
- Слаг: транслитерация названия (ру → латиница), уникальный в пределах бренда.
"""

import re

from django.db import transaction

TRANSLIT = {
    "а": "a", "б": "b", "в": "v", "г": "g", "д": "d", "е": "e", "ё": "e", "ж": "zh", "з": "z", "и": "i", "й": "y",
    "к": "k", "л": "l", "м": "m", "н": "n", "о": "o", "п": "p", "р": "r", "с": "s", "т": "t", "у": "u", "ф": "f",
    "х": "h", "ц": "ts", "ч": "ch", "ш": "sh", "щ": "sch", "ъ": "", "ы": "y", "ь": "", "э": "e", "ю": "yu", "я": "ya",
    "і": "i", "ї": "yi", "є": "ye", "ґ": "g",
}
SLUG_RE = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")
SLUG_MAX = 120


def slugify_ru(text: str, max_len: int = 80) -> str:
    s = "".join(TRANSLIT.get(ch, ch) for ch in (text or "").lower())
    s = re.sub(r"[^a-z0-9]+", "-", s).strip("-")
    s = s[:max_len].rstrip("-")
    return s or "item"


def unique_slug(model, brand, base: str, exclude_pk=None) -> str:
    base = slugify_ru(base) if not SLUG_RE.match(base or "") else base[:SLUG_MAX]
    qs = model.objects.filter(brand=brand)
    if exclude_pk:
        qs = qs.exclude(pk=exclude_pk)
    taken = set(qs.filter(slug__startswith=base).values_list("slug", flat=True))
    if base not in taken:
        return base
    n = 2
    while f"{base}-{n}" in taken:
        n += 1
    return f"{base}-{n}"


def ean13_check_digit(d12: str) -> str:
    total = sum(int(c) * (3 if i % 2 else 1) for i, c in enumerate(d12))
    return str((10 - total % 10) % 10)


def is_valid_ean13(code: str) -> bool:
    return bool(re.fullmatch(r"\d{13}", code or "")) and ean13_check_digit(code[:12]) == code[12]


def sku_prefix(brand) -> str:
    if brand.sku_prefix:
        return brand.sku_prefix
    letters = re.sub(r"[^A-Za-z0-9]", "", brand.slug).upper()[:3] or "SKU"
    return f"{letters}-"


def _next(brand, kind: str) -> int:
    from apps.inventory.models import DocumentSequence

    seq, _ = DocumentSequence.objects.select_for_update().get_or_create(brand=brand, doc_type=kind)
    seq.last_number += 1
    seq.save(update_fields=["last_number"])
    return seq.last_number


def next_sku(brand) -> str:
    from .models import Product

    prefix = sku_prefix(brand)
    with transaction.atomic():
        while True:
            sku = f"{prefix}{_next(brand, 'sku'):06d}"
            if not Product.objects.filter(brand=brand, sku=sku).exists():
                return sku


def next_barcode(brand) -> str:
    from .models import Product

    with transaction.atomic():
        while True:
            d12 = f"200{_next(brand, 'barcode'):09d}"
            code = d12 + ean13_check_digit(d12)
            if not Product.objects.filter(brand=brand, barcode=code).exists():
                return code
