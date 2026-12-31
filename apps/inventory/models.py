from decimal import Decimal

from django.conf import settings
from django.core.validators import MinValueValidator
from django.db import models
from django.utils import timezone

from apps.brands.models import Brand, Location
from apps.catalog.models import Product

QTY = {"max_digits": 14, "decimal_places": 3}


class Stock(models.Model):
    """Текущий остаток товара на складе. Меняется только через services.apply_moves."""

    brand = models.ForeignKey(Brand, on_delete=models.CASCADE, related_name="+")
    location = models.ForeignKey(Location, on_delete=models.PROTECT, related_name="stocks")
    product = models.ForeignKey(Product, on_delete=models.PROTECT, related_name="stocks")
    quantity = models.DecimalField("Остаток", default=Decimal(0), **QTY)
    min_quantity = models.DecimalField("Минимальный остаток", default=Decimal(0), validators=[MinValueValidator(0)], **QTY)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["location", "product"], name="uniq_stock_location_product"),
            models.CheckConstraint(condition=models.Q(quantity__gte=0), name="stock_quantity_non_negative"),
        ]
        indexes = [models.Index(fields=["brand", "product"])]


class StockMove(models.Model):
    """Регистр движений: каждая строка — приход (+) или расход (−) товара по складу от документа."""

    brand = models.ForeignKey(Brand, on_delete=models.CASCADE, related_name="+")
    location = models.ForeignKey(Location, on_delete=models.PROTECT, related_name="stock_moves")
    product = models.ForeignKey(Product, on_delete=models.PROTECT, related_name="stock_moves")
    quantity = models.DecimalField(**QTY)
    doc_type = models.CharField(max_length=20)
    doc_id = models.PositiveBigIntegerField()
    doc_number = models.CharField(max_length=20)
    moved_at = models.DateTimeField()
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        indexes = [
            models.Index(fields=["brand", "location", "product", "moved_at"]),
            models.Index(fields=["brand", "product", "moved_at"]),
            models.Index(fields=["doc_type", "doc_id"]),
        ]


class DocumentSequence(models.Model):
    brand = models.ForeignKey(Brand, on_delete=models.CASCADE, related_name="+")
    doc_type = models.CharField(max_length=20)
    last_number = models.PositiveIntegerField(default=0)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["brand", "doc_type"], name="uniq_sequence")]


class Document(models.Model):
    """Общая часть складских документов. Номер выдаётся при создании, остатки меняются при проведении."""

    class Status(models.TextChoices):
        DRAFT = "draft", "Черновик"
        POSTED = "posted", "Проведён"

    DOC_TYPE = ""  # переопределяется: receipt, writeoff, …
    PREFIX = ""

    brand = models.ForeignKey(Brand, on_delete=models.CASCADE, related_name="+")
    number = models.CharField("Номер", max_length=20)
    date = models.DateTimeField("Дата", default=timezone.now)
    status = models.CharField("Статус", max_length=20, choices=Status.choices, default=Status.DRAFT)
    comment = models.TextField("Комментарий", blank=True)
    author = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, related_name="+")
    posted_at = models.DateTimeField(null=True, blank=True)
    posted_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True, related_name="+")
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        abstract = True
        ordering = ["-date", "-id"]

    def __str__(self):
        return self.number

    def build_moves(self):
        """[(location_id, product_id, quantity_со_знаком)] — что документ делает с остатками."""
        raise NotImplementedError

    def locations(self):
        """Склады, затрагиваемые документом (для проверки, что они активны)."""
        raise NotImplementedError


class DocumentLine(models.Model):
    product = models.ForeignKey(Product, on_delete=models.PROTECT, related_name="+")
    quantity = models.DecimalField("Количество", validators=[MinValueValidator(Decimal("0.001"))], **QTY)

    class Meta:
        abstract = True
        ordering = ["id"]


# ---------- оприходование ----------


class Receipt(Document):
    DOC_TYPE = "receipt"
    PREFIX = "ОП"

    location = models.ForeignKey(Location, on_delete=models.PROTECT, related_name="+", verbose_name="Склад")

    class Meta(Document.Meta):
        constraints = [models.UniqueConstraint(fields=["brand", "number"], name="uniq_receipt_number")]
        verbose_name = "Оприходование"

    def build_moves(self):
        return [(self.location_id, l.product_id, l.quantity) for l in self.lines.all()]

    def locations(self):
        return [self.location]


class ReceiptLine(DocumentLine):
    document = models.ForeignKey(Receipt, on_delete=models.CASCADE, related_name="lines")


# ---------- списание ----------


class WriteOff(Document):
    DOC_TYPE = "writeoff"
    PREFIX = "СП"

    class Reason(models.TextChoices):
        DAMAGE = "damage", "Порча, брак"
        LOSS = "loss", "Утеря, недостача"
        EXPIRED = "expired", "Истёк срок"
        OWN_USE = "own_use", "Собственные нужды"
        OTHER = "other", "Другое"

    location = models.ForeignKey(Location, on_delete=models.PROTECT, related_name="+", verbose_name="Склад")
    reason = models.CharField("Причина", max_length=20, choices=Reason.choices, default=Reason.DAMAGE)

    class Meta(Document.Meta):
        constraints = [models.UniqueConstraint(fields=["brand", "number"], name="uniq_writeoff_number")]
        verbose_name = "Списание"

    def build_moves(self):
        return [(self.location_id, l.product_id, -l.quantity) for l in self.lines.all()]

    def locations(self):
        return [self.location]


class WriteOffLine(DocumentLine):
    document = models.ForeignKey(WriteOff, on_delete=models.CASCADE, related_name="lines")


# ---------- перемещение ----------


class Transfer(Document):
    """Перемещение внутри бренда в два шага.

    draft → shipped: товар списан с отправителя и числится «в пути»;
    shipped → received: получатель принял фактическое количество, разница — расхождение.
    Движения отправки и приёмки пишутся под разными doc_type, чтобы отменять их по отдельности.
    """

    DOC_TYPE = "transfer"
    PREFIX = "ПМ"
    MOVE_OUT = "transfer_out"
    MOVE_IN = "transfer_in"

    class Status(models.TextChoices):
        DRAFT = "draft", "Черновик"
        SHIPPED = "shipped", "В пути"
        RECEIVED = "received", "Принят"

    status = models.CharField("Статус", max_length=20, choices=Status.choices, default=Status.DRAFT)
    source = models.ForeignKey(Location, on_delete=models.PROTECT, related_name="+", verbose_name="Откуда")
    destination = models.ForeignKey(Location, on_delete=models.PROTECT, related_name="+", verbose_name="Куда")
    shipped_at = models.DateTimeField(null=True, blank=True)
    shipped_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True, related_name="+")
    received_at = models.DateTimeField(null=True, blank=True)
    received_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True, related_name="+")

    class Meta(Document.Meta):
        constraints = [
            models.UniqueConstraint(fields=["brand", "number"], name="uniq_transfer_number"),
            models.CheckConstraint(condition=~models.Q(source=models.F("destination")), name="transfer_distinct_locations"),
        ]
        indexes = [models.Index(fields=["brand", "status", "destination"])]
        verbose_name = "Перемещение"

    def locations(self):
        return [self.source, self.destination]


class Inventory(Document):
    """Инвентаризация склада или точки.

    partial — меняются только посчитанные товары; full — всё, что не посчитано, считается нулём.
    Подсчёт пишется на сервер сразу (скан/ввод), при проведении остатки выравниваются по факту.
    """

    DOC_TYPE = "inventory"
    PREFIX = "ИН"

    class Mode(models.TextChoices):
        PARTIAL = "partial", "Частичная"
        FULL = "full", "Полная"

    location = models.ForeignKey(Location, on_delete=models.PROTECT, related_name="+", verbose_name="Склад")
    mode = models.CharField("Вид", max_length=10, choices=Mode.choices, default=Mode.PARTIAL)

    class Meta(Document.Meta):
        constraints = [models.UniqueConstraint(fields=["brand", "number"], name="uniq_inventory_number")]
        verbose_name = "Инвентаризация"

    def locations(self):
        return [self.location]


class InventoryLine(models.Model):
    document = models.ForeignKey(Inventory, on_delete=models.CASCADE, related_name="lines")
    product = models.ForeignKey(Product, on_delete=models.PROTECT, related_name="+")
    # Учётный остаток, когда строку начали считать — для предупреждения «пока считали, остаток изменился»
    quantity_book = models.DecimalField("Учёт", default=Decimal(0), **QTY)
    quantity_counted = models.DecimalField("Факт", null=True, blank=True, validators=[MinValueValidator(0)], **QTY)
    # Заполняется при проведении
    quantity_book_posted = models.DecimalField(null=True, blank=True, **QTY)
    difference = models.DecimalField(null=True, blank=True, **QTY)
    auto_added = models.BooleanField(default=False)  # строка добавлена при проведении полной инвентаризации
    counted_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["id"]
        constraints = [models.UniqueConstraint(fields=["document", "product"], name="uniq_inventory_line_product")]


class TransferLine(DocumentLine):
    document = models.ForeignKey(Transfer, on_delete=models.CASCADE, related_name="lines")
    quantity_received = models.DecimalField("Принято", null=True, blank=True, **QTY)

    @property
    def discrepancy(self):
        if self.quantity_received is None:
            return None
        return self.quantity - self.quantity_received
