"""История продаж для демо-бренда: чеки за N дней на всех точках, скидки с причинами, разные оплаты, возвраты.

    manage.py seed_sales [--brand demo] [--days 45]

Перед продажами приходует на точки запас (документом, датированным до начала истории).
Повторно не запускается, если у бренда уже больше 50 продаж.
"""

import random
from datetime import datetime, time, timedelta
from decimal import Decimal
from zoneinfo import ZoneInfo

from django.contrib.auth import get_user_model
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from django.utils import timezone

from apps.brands.models import Brand, Location, Membership
from apps.catalog.models import Product
from apps.inventory import services as inv
from apps.inventory.models import Receipt, ReceiptLine, Stock
from apps.sales import services
from apps.sales.models import Sale

REASONS = ["Постоянный клиент", "Акция", "Уценка, дефект", "Сотрудник", "Округление суммы"]
COMMENTS = ["Подарочная упаковка", "Покупатель вернётся за вторым размером", "Оплата по QR", "Отложили на кассе", "Просил чек на почту"]
SELLERS = [("anna_p", "Анна", "Петрова"), ("igor_s", "Игорь", "Смирнов")]


class Command(BaseCommand):
    help = "Сгенерировать историю продаж для демо-бренда"

    def add_arguments(self, parser):
        parser.add_argument("--brand", default="demo")
        parser.add_argument("--days", type=int, default=45)

    def handle(self, *args, brand, days, **opts):
        b = Brand.objects.filter(slug=brand).first()
        if b is None:
            raise CommandError(f"Бренд {brand!r} не найден")
        if Sale.objects.filter(brand=b).count() > 50:
            self.stdout.write("Продажи уже есть — пропускаем.")
            return
        tz = ZoneInfo(b.timezone)
        timezone.activate(tz)
        rnd = random.Random(f"sales-{brand}")
        today = timezone.localdate()
        start = today - timedelta(days=days - 1)

        sellers = self._sellers(b)
        stores = list(Location.objects.filter(brand=b, kind="store", is_active=True))
        products = list(Product.objects.filter(brand=b, is_active=True))
        admin = b.memberships.filter(role="admin").first().user
        self._stock_up(b, stores, products, admin, datetime.combine(start - timedelta(days=1), time(9, 0), tzinfo=tz), rnd)

        made = returns = 0
        for i in range(days):
            day = start + timedelta(days=i)
            weekend = day.isoweekday() >= 6
            for store in stores:
                stock = {s.product_id: s.quantity for s in Stock.objects.filter(location=store, quantity__gte=1)}
                pool = [p for p in products if p.id in stock]
                n = rnd.randint(6, 16) + (rnd.randint(3, 8) if weekend else 0)
                for _ in range(n):
                    if not pool:
                        break
                    when = datetime.combine(day, time(rnd.randint(10, 20), rnd.randint(0, 59)), tzinfo=tz)
                    if when > timezone.now():
                        continue
                    lines, used = [], set()
                    for p in rnd.sample(pool, k=min(len(pool), rnd.choice([1, 1, 1, 2, 2, 3, 4]))):
                        q = Decimal(str(rnd.choice([0.5, 1, 1.5]))) if p.unit == "kg" else Decimal(rnd.choice([1, 1, 1, 2]))
                        if stock.get(p.id, 0) < q or p.id in used:
                            continue
                        used.add(p.id)
                        disc = Decimal(0)
                        if rnd.random() < 0.08:
                            disc = (p.price * q * Decimal(rnd.choice([5, 10, 15])) / 100).quantize(Decimal("1"))
                        lines.append({"product": p, "quantity": q, "discount": disc})
                    if not lines:
                        continue
                    gross = sum(l["product"].price * l["quantity"] - l["discount"] for l in lines)
                    order_disc = (gross * Decimal(rnd.choice([5, 10])) / 100).quantize(Decimal("1")) if rnd.random() < 0.07 else Decimal(0)
                    has_disc = order_disc > 0 or any(l["discount"] for l in lines)
                    total = gross - order_disc
                    r = rnd.random()
                    if r < 0.07 and total > 200:
                        cash = (total * Decimal("0.4")).quantize(Decimal("1"))
                        payments = [{"method": "cash", "amount": cash}, {"method": "card", "amount": total - cash}]
                    else:
                        payments = [{"method": "card" if r < 0.62 else "cash" if r < 0.96 else "transfer", "amount": total}]
                    try:
                        sale = services.checkout(
                            b, rnd.choice(sellers), location=store, lines=lines, payments=payments,
                            order_discount=order_disc, discount_reason=rnd.choice(REASONS) if has_disc else "",
                            comment=rnd.choice(COMMENTS) if rnd.random() < 0.05 else "", date=when,
                        )
                    except Exception as e:  # нехватка из-за округлений — пропускаем чек
                        self.stderr.write(f"skip: {e}")
                        continue
                    made += 1
                    for l in lines:
                        stock[l["product"].id] -= l["quantity"]
                    pool = [p for p in pool if stock.get(p.id, 0) >= 1]
                    if rnd.random() < 0.035:
                        l = lines[0]
                        ret_date = min(timezone.now(), when + timedelta(days=rnd.randint(0, 3), hours=rnd.randint(1, 5)))
                        services.create_return(
                            sale, sale.author, lines=[{"product": l["product"], "quantity": l["quantity"]}],
                            reason=rnd.choice(["changed_mind", "defect", "mistake"]), payment_method=payments[0]["method"], date=ret_date,
                        )
                        stock[l["product"].id] += l["quantity"]
                        returns += 1
        self.stdout.write(self.style.SUCCESS(f"{b.name}: продаж {made}, возвратов {returns}"))

    def _sellers(self, b):
        User = get_user_model()
        out = [m.user for m in b.memberships.filter(is_active=True).select_related("user")]
        for username, first, last in SELLERS:
            u, created = User.objects.get_or_create(username=username, defaults={"first_name": first, "last_name": last})
            if created:
                u.set_unusable_password()  # демо-продавец: в систему не входит
                u.save()
            Membership.objects.get_or_create(user=u, brand=b, defaults={"role": "employee"})
            out.append(u)
        return out

    @transaction.atomic
    def _stock_up(self, b, stores, products, user, when, rnd):
        for store in stores:
            doc = Receipt.objects.create(brand=b, location=store, number=inv.next_number(b, Receipt), author=user,
                                         date=when, comment="Запас под историю продаж (демо)")
            ReceiptLine.objects.bulk_create(
                ReceiptLine(document=doc, product=p, quantity=Decimal(rnd.randint(25, 40)) if p.unit != "kg" else Decimal("30"))
                for p in products
            )
            inv.post(doc, user)
