import uuid
from pathlib import Path

from django.conf import settings
from django.contrib.postgres.indexes import GinIndex, OpClass
from django.core.validators import MinValueValidator, RegexValidator
from django.db import models
from django.db.models.functions import Upper
from simple_history.models import HistoricalRecords

from apps.brands.models import Brand


class Category(models.Model):
    brand = models.ForeignKey(Brand, on_delete=models.CASCADE, related_name="categories")
    name = models.CharField("Название", max_length=200)
    slug = models.SlugField("Адрес на сайте", max_length=120, blank=True)
    parent = models.ForeignKey(
        "self", on_delete=models.PROTECT, null=True, blank=True, related_name="children", verbose_name="Родитель"
    )
    sort_order = models.PositiveIntegerField("Порядок", default=0)

    class Meta:
        ordering = ["sort_order", "name"]
        constraints = [
            models.UniqueConstraint(fields=["brand", "slug"], condition=~models.Q(slug=""), name="uniq_category_brand_slug"),
        ]
        verbose_name = "Категория"
        verbose_name_plural = "Категории"

    def __str__(self):
        return self.name


class Attribute(models.Model):
    """Характеристика товара. Набор характеристик задаётся для категории и наследуется подкатегориями."""

    class Type(models.TextChoices):
        STRING = "string", "Текст"
        NUMBER = "number", "Число"
        BOOL = "bool", "Да / нет"
        CHOICE = "choice", "Выбор из списка"

    brand = models.ForeignKey(Brand, on_delete=models.CASCADE, related_name="attributes")
    code = models.CharField(
        "Код",
        max_length=40,
        validators=[RegexValidator(r"^[a-z][a-z0-9_]*$", "Латинские строчные буквы, цифры и _, начиная с буквы.")],
    )
    name = models.CharField("Название", max_length=200)
    type = models.CharField("Тип", max_length=10, choices=Type.choices, default=Type.STRING)
    unit = models.CharField("Единица", max_length=20, blank=True)
    is_filterable = models.BooleanField("Показывать в фильтрах", default=True)
    sort_order = models.PositiveIntegerField("Порядок", default=0)

    class Meta:
        ordering = ["sort_order", "name"]
        constraints = [models.UniqueConstraint(fields=["brand", "code"], name="uniq_attribute_brand_code")]
        verbose_name = "Характеристика"
        verbose_name_plural = "Характеристики"

    def __str__(self):
        return self.name


class AttributeOption(models.Model):
    attribute = models.ForeignKey(Attribute, on_delete=models.CASCADE, related_name="options")
    value = models.CharField("Значение", max_length=200)
    sort_order = models.PositiveIntegerField(default=0)

    class Meta:
        ordering = ["sort_order", "id"]
        constraints = [models.UniqueConstraint(fields=["attribute", "value"], name="uniq_option_value")]


class CategoryAttribute(models.Model):
    category = models.ForeignKey(Category, on_delete=models.CASCADE, related_name="category_attributes")
    attribute = models.ForeignKey(Attribute, on_delete=models.CASCADE, related_name="category_links")
    is_required = models.BooleanField("Обязательная", default=False)
    sort_order = models.PositiveIntegerField(default=0)

    class Meta:
        ordering = ["sort_order", "id"]
        constraints = [models.UniqueConstraint(fields=["category", "attribute"], name="uniq_category_attribute")]


class Product(models.Model):
    class Unit(models.TextChoices):
        PCS = "pcs", "шт"
        KG = "kg", "кг"
        G = "g", "г"
        L = "l", "л"
        M = "m", "м"
        M2 = "m2", "м²"
        PACK = "pack", "уп"
        SET = "set", "компл"

    brand = models.ForeignKey(Brand, on_delete=models.CASCADE, related_name="products")
    sku = models.CharField("Артикул", max_length=64)
    barcode = models.CharField("Штрихкод", max_length=64, blank=True)
    name = models.CharField("Наименование", max_length=300)
    slug = models.SlugField("Адрес на сайте", max_length=120, blank=True)
    category = models.ForeignKey(Category, on_delete=models.PROTECT, related_name="products", verbose_name="Категория")
    unit = models.CharField("Единица", max_length=10, choices=Unit.choices, default=Unit.PCS)
    price = models.DecimalField("Цена", max_digits=12, decimal_places=2, default=0, validators=[MinValueValidator(0)])
    description = models.TextField("Описание", blank=True)
    attributes = models.JSONField("Характеристики", default=dict, blank=True)
    is_active = models.BooleanField("Активен", default=True)
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True, related_name="+"
    )
    updated_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True, related_name="+"
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    history = HistoricalRecords(excluded_fields=["created_by", "updated_by", "created_at", "updated_at", "slug"])

    class Meta:
        ordering = ["name"]
        constraints = [
            models.UniqueConstraint(fields=["brand", "sku"], name="uniq_product_brand_sku"),
            models.UniqueConstraint(
                fields=["brand", "barcode"], condition=~models.Q(barcode=""), name="uniq_product_brand_barcode"
            ),
            models.UniqueConstraint(fields=["brand", "slug"], condition=~models.Q(slug=""), name="uniq_product_brand_slug"),
        ]
        indexes = [
            GinIndex(fields=["attributes"], name="product_attributes_gin"),
            GinIndex(OpClass(Upper("name"), name="gin_trgm_ops"), name="product_name_trgm"),
            GinIndex(OpClass(Upper("sku"), name="gin_trgm_ops"), name="product_sku_trgm"),
            models.Index(fields=["brand", "category"]),
        ]
        verbose_name = "Товар"
        verbose_name_plural = "Товары"

    def __str__(self):
        return f"{self.sku} {self.name}"


def _upload_path(instance, filename, kind):
    ext = Path(filename).suffix.lower()[:10]
    p = instance.product
    return f"brands/{p.brand_id}/products/{p.id}/{kind}/{uuid.uuid4().hex}{ext}"


def image_path(instance, filename):
    return _upload_path(instance, filename, "images")


def thumb_path(instance, filename):
    return _upload_path(instance, filename, "thumbs")


def file_path(instance, filename):
    return _upload_path(instance, filename, "files")


class ProductImage(models.Model):
    product = models.ForeignKey(Product, on_delete=models.CASCADE, related_name="images")
    image = models.ImageField(upload_to=image_path)
    thumbnail = models.ImageField(upload_to=thumb_path, blank=True)
    is_main = models.BooleanField(default=False)
    sort_order = models.PositiveIntegerField(default=0)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-is_main", "sort_order", "id"]


class ProductFile(models.Model):
    product = models.ForeignKey(Product, on_delete=models.CASCADE, related_name="files")
    file = models.FileField(upload_to=file_path)
    title = models.CharField("Название", max_length=255)
    size = models.PositiveBigIntegerField(default=0)
    uploaded_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, related_name="+")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]
