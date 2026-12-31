"""Демо-данные для бренда (по умолчанию «demo»): склады, точки, категории, характеристики, товары.

    manage.py seed_demo [--brand demo] [--products 200]

Повторный запуск не плодит дубликаты: всё ищется по кодам/артикулам.
"""

import random
from decimal import Decimal

from django.core.management.base import BaseCommand, CommandError
from django.db import transaction

from apps.brands.models import Brand, Location
from apps.catalog.codes import next_barcode, unique_slug
from apps.catalog.models import Attribute, AttributeOption, Category, CategoryAttribute, Product

LOCATIONS = [
    ("warehouse", "WH1", "Центральный склад", "ул. Складская, 1"),
    ("warehouse", "WH2", "Склад «Север»", "пр. Промышленный, 14"),
    ("store", "S1", "Точка на Ленина", "ул. Ленина, 10"),
    ("store", "S2", "Точка в ТЦ «Галерея»", "ул. Морская, 3"),
    ("store", "S3", "Точка у вокзала", "Привокзальная пл., 2"),
]

ATTRIBUTES = [
    ("color", "Цвет", "choice", "", ["Белый", "Чёрный", "Серый", "Красный", "Синий", "Зелёный"]),
    ("material", "Материал", "choice", "", ["Хлопок", "Лён", "Полиэстер", "Шерсть"]),
    ("size", "Размер", "choice", "", ["XS", "S", "M", "L", "XL", "XXL"]),
    ("volume", "Объём", "number", "л", []),
    ("power", "Мощность", "number", "Вт", []),
    ("weight", "Вес", "number", "г", []),
    ("dishwasher", "Можно в посудомойку", "bool", "", []),
    ("country", "Страна производства", "choice", "", ["Россия", "Китай", "Турция", "Беларусь"]),
    ("note", "Примечание", "string", "", []),
]

# категория: (родитель, [(код, обязательная)])
CATEGORIES = {
    "Одежда": (None, [("color", True), ("material", False), ("country", False)]),
    "Футболки": ("Одежда", [("size", True)]),
    "Свитеры": ("Одежда", [("size", True)]),
    "Посуда": (None, [("color", False), ("dishwasher", False), ("country", False)]),
    "Кружки": ("Посуда", [("volume", True)]),
    "Тарелки": ("Посуда", [("weight", False)]),
    "Бытовая техника": (None, [("color", False), ("power", True), ("country", False)]),
    "Чайники": ("Бытовая техника", [("volume", True)]),
}

NAMES = {
    "Футболки": ["Футболка базовая", "Футболка оверсайз", "Футболка с принтом", "Футболка поло"],
    "Свитеры": ["Свитер вязаный", "Свитер с горлом", "Джемпер тонкий"],
    "Кружки": ["Кружка керамическая", "Кружка эмалированная", "Кружка-термос", "Кружка большая"],
    "Тарелки": ["Тарелка обеденная", "Тарелка десертная", "Тарелка глубокая"],
    "Чайники": ["Чайник электрический", "Чайник стеклянный", "Чайник с терморегулятором"],
}


class Command(BaseCommand):
    help = "Заполнить бренд демо-данными каталога"

    def add_arguments(self, parser):
        parser.add_argument("--brand", default="demo")
        parser.add_argument("--products", type=int, default=200)

    @transaction.atomic
    def handle(self, *args, brand, products, **opts):
        b = Brand.objects.filter(slug=brand).first()
        if b is None:
            raise CommandError(f"Бренд {brand!r} не найден")
        rnd = random.Random(f"seed-{brand}")

        for kind, code, name, address in LOCATIONS:
            Location.objects.get_or_create(brand=b, code=code, defaults={"kind": kind, "name": name, "address": address})

        attrs = {}
        for i, (code, name, typ, unit, options) in enumerate(ATTRIBUTES):
            a, _ = Attribute.objects.get_or_create(
                brand=b, code=code, defaults={"name": name, "type": typ, "unit": unit, "sort_order": i}
            )
            for n, v in enumerate(options):
                AttributeOption.objects.get_or_create(attribute=a, value=v, defaults={"sort_order": n})
            attrs[code] = a

        cats = {}
        for name, (parent, links) in CATEGORIES.items():
            c, _ = Category.objects.get_or_create(
                brand=b, name=name, defaults={"parent": cats.get(parent), "slug": unique_slug(Category, b, name)}
            )
            for n, (code, req) in enumerate(links):
                CategoryAttribute.objects.get_or_create(
                    category=c, attribute=attrs[code], defaults={"is_required": req, "sort_order": n}
                )
            cats[name] = c

        def values(cat):
            v = {}
            chain = [cat.name] + ([cat.parent.name] if cat.parent else [])
            codes = {code for name in chain for code, _ in CATEGORIES[name][1]}
            for code in codes:
                a = attrs[code]
                if a.type == "choice":
                    v[code] = rnd.choice([o.value for o in a.options.all()])
                elif a.type == "bool":
                    v[code] = rnd.random() < 0.6
                elif code == "volume":
                    v[code] = rnd.choice([0.3, 0.35, 0.4, 0.5, 1.5, 1.7, 2])
                elif code == "power":
                    v[code] = rnd.choice([1500, 1800, 2000, 2200, 2400])
                elif code == "weight":
                    v[code] = rnd.choice([280, 350, 420, 500])
            return v

        leafs = list(NAMES)
        created = 0
        for i in range(1, products + 1):
            cat = cats[leafs[i % len(leafs)]]
            sku = f"D-{i:05d}"
            if Product.objects.filter(brand=b, sku=sku).exists():
                continue
            price = Decimal(rnd.choice([190, 290, 390, 490, 790, 990, 1490, 1990, 2490, 3990]))
            name = f"{rnd.choice(NAMES[cat.name])} {i:03d}"
            Product.objects.create(
                brand=b, sku=sku, barcode=next_barcode(b), slug=unique_slug(Product, b, name),
                name=name, category=cat, price=price,
                attributes=values(cat), is_active=rnd.random() > 0.05,
            )
            created += 1
        self.stdout.write(self.style.SUCCESS(f"{b.name}: товаров создано {created}"))
        self._seed_stock(b, rnd)

    def _seed_stock(self, b, rnd):
        """Начальные остатки: по одному проведённому оприходованию на каждый склад и точку."""
        from apps.inventory import services
        from apps.inventory.models import Receipt, ReceiptLine, Stock, StockMove

        if StockMove.objects.filter(brand=b).exists():
            self.stdout.write("Остатки уже есть — пропускаем.")
            return
        user = b.memberships.filter(role="admin").first()
        user = user.user if user else None
        products = list(Product.objects.filter(brand=b, is_active=True))
        for loc in Location.objects.filter(brand=b, is_active=True):
            is_store = loc.kind == "store"
            doc = Receipt.objects.create(
                brand=b, location=loc, number=services.next_number(b, Receipt), author=user,
                comment="Начальные остатки (демо)",
            )
            picked = rnd.sample(products, k=min(len(products), 60 if is_store else 150))
            ReceiptLine.objects.bulk_create(
                ReceiptLine(document=doc, product=p, quantity=rnd.randint(1, 12) if is_store else rnd.randint(10, 120))
                for p in picked
            )
            services.post(doc, user)
            if is_store:
                for s in Stock.objects.filter(location=loc, product__in=picked[:40]):
                    s.min_quantity = rnd.choice([3, 5, 8])
                    s.save(update_fields=["min_quantity"])
        self.stdout.write(self.style.SUCCESS("Начальные остатки проведены."))
