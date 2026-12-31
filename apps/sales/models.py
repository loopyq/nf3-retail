from decimal import Decimal

from django.core.validators import MinValueValidator
from django.db import models

from apps.brands.models import Location
from apps.inventory.models import QTY, Document, DocumentLine

MONEY = {"max_digits": 14, "decimal_places": 2}


class PaymentMethod(models.TextChoices):
    CASH = "cash", "Наличные"
    CARD = "card", "Карта"
    TRANSFER = "transfer", "Перевод"
    OTHER = "other", "Другое"


class SalePaymentKind(models.TextChoices):
    """Способ оплаты чека: один из способов или «смешанная» (детали — в SalePayment)."""

    CASH = "cash", "Наличные"
    CARD = "card", "Карта"
    TRANSFER = "transfer", "Перевод"
    OTHER = "other", "Другое"
    MIXED = "mixed", "Смешанная"


class Sale(Document):
    """Продажа на точке. Создаётся и проводится одним действием (checkout); товар списывается с точки."""

    DOC_TYPE = "sale"
    PREFIX = "ПР"

    location = models.ForeignKey(Location, on_delete=models.PROTECT, related_name="+", verbose_name="Точка")
    payment_method = models.CharField("Оплата", max_length=20, choices=SalePaymentKind.choices, default=SalePaymentKind.CASH)
    subtotal = models.DecimalField("Сумма без скидки", default=Decimal(0), **MONEY)
    # Скидка на весь чек (разносится по строкам) + сумма всех скидок чека
    order_discount = models.DecimalField("Скидка на чек", default=Decimal(0), **MONEY)
    discount_total = models.DecimalField("Скидка", default=Decimal(0), **MONEY)
    discount_reason = models.CharField("Причина скидки", max_length=200, blank=True)
    total = models.DecimalField("Итого", default=Decimal(0), **MONEY)

    class Meta(Document.Meta):
        constraints = [models.UniqueConstraint(fields=["brand", "number"], name="uniq_sale_number")]
        indexes = [models.Index(fields=["brand", "status", "date"]), models.Index(fields=["brand", "location", "date"])]
        verbose_name = "Продажа"

    def build_moves(self):
        return [(self.location_id, l.product_id, -l.quantity) for l in self.lines.all()]

    def locations(self):
        return [self.location]


class SaleLine(DocumentLine):
    document = models.ForeignKey(Sale, on_delete=models.CASCADE, related_name="lines")
    price = models.DecimalField("Цена", validators=[MinValueValidator(0)], **MONEY)
    discount = models.DecimalField("Скидка", default=Decimal(0), validators=[MinValueValidator(0)], **MONEY)
    # Доля скидки на чек, приходящаяся на строку
    order_discount = models.DecimalField("Доля скидки на чек", default=Decimal(0), **MONEY)
    amount = models.DecimalField("Сумма", **MONEY)


class SalePayment(models.Model):
    """Оплата чека: при смешанной оплате — несколько строк (часть наличными, часть картой…)."""

    sale = models.ForeignKey(Sale, on_delete=models.CASCADE, related_name="payments")
    method = models.CharField("Способ", max_length=20, choices=PaymentMethod.choices)
    amount = models.DecimalField("Сумма", validators=[MinValueValidator(Decimal("0.01"))], **MONEY)

    class Meta:
        ordering = ["id"]
        constraints = [models.UniqueConstraint(fields=["sale", "method"], name="uniq_sale_payment_method")]


class SaleReturn(Document):
    """Возврат по продаже: товар возвращается на остаток точки продажи."""

    DOC_TYPE = "return"
    PREFIX = "ВЗ"

    class Reason(models.TextChoices):
        CHANGED_MIND = "changed_mind", "Не подошёл, передумал"
        DEFECT = "defect", "Брак"
        MISTAKE = "mistake", "Ошибка продажи"
        OTHER = "other", "Другое"

    sale = models.ForeignKey(Sale, on_delete=models.PROTECT, related_name="returns", verbose_name="Продажа")
    location = models.ForeignKey(Location, on_delete=models.PROTECT, related_name="+", verbose_name="Точка")
    reason = models.CharField("Причина", max_length=20, choices=Reason.choices, default=Reason.CHANGED_MIND)
    payment_method = models.CharField("Возврат денег", max_length=20, choices=PaymentMethod.choices, default=PaymentMethod.CASH)
    total = models.DecimalField("Сумма возврата", default=Decimal(0), **MONEY)

    class Meta(Document.Meta):
        constraints = [models.UniqueConstraint(fields=["brand", "number"], name="uniq_return_number")]
        verbose_name = "Возврат"

    def build_moves(self):
        return [(self.location_id, l.product_id, l.quantity) for l in self.lines.all()]

    def locations(self):
        return [self.location]


class SaleReturnLine(DocumentLine):
    document = models.ForeignKey(SaleReturn, on_delete=models.CASCADE, related_name="lines")
    amount = models.DecimalField("Сумма", **MONEY)
