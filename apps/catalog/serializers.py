from django.db import transaction
from rest_framework import serializers

from apps.brands.scoping import BrandRelatedField

from .models import Attribute, AttributeOption, Category, CategoryAttribute, Product, ProductFile, ProductImage
from .codes import SLUG_MAX, SLUG_RE, next_barcode, next_sku, unique_slug
from .schema import category_path, descendant_ids, effective_schema, validate_attributes


def _check_slug(model, serializer, value):
    value = (value or "").strip().lower()
    if not value:
        return value  # пусто — сделаем из названия
    if len(value) > SLUG_MAX or not SLUG_RE.match(value):
        raise serializers.ValidationError("Только латинские строчные буквы, цифры и дефис, например futbolka-belaya.")
    qs = model.objects.filter(brand=serializer.context["brand"], slug=value)
    if serializer.instance:
        qs = qs.exclude(pk=serializer.instance.pk)
    if qs.exists():
        raise serializers.ValidationError("Такой адрес уже занят в этом бренде.")
    return value


def media_url(brand_slug, kind, obj_id, thumb=False):
    return f"/api/b/{brand_slug}/media/{kind}/{obj_id}/" + ("?thumb=1" if thumb else "")


# ---------- характеристики ----------


class AttributeSerializer(serializers.ModelSerializer):
    options = serializers.ListField(child=serializers.CharField(max_length=200), required=False, write_only=True)
    type_display = serializers.CharField(source="get_type_display", read_only=True)
    categories_count = serializers.IntegerField(read_only=True)

    class Meta:
        model = Attribute
        fields = [
            "id", "code", "name", "type", "type_display", "unit", "is_filterable", "sort_order",
            "options", "categories_count",
        ]

    def to_representation(self, obj):
        data = super().to_representation(obj)
        data["options"] = [o.value for o in obj.options.all()]
        return data

    def validate_code(self, value):
        qs = Attribute.objects.filter(brand=self.context["brand"], code=value)
        if self.instance:
            if value != self.instance.code:
                raise serializers.ValidationError("Код характеристики изменить нельзя: по нему хранятся значения.")
            qs = qs.exclude(pk=self.instance.pk)
        if qs.exists():
            raise serializers.ValidationError("Характеристика с таким кодом уже есть.")
        return value

    def validate(self, attrs):
        inst = self.instance
        typ = attrs.get("type", inst.type if inst else Attribute.Type.STRING)
        options = attrs.get("options")
        if options is not None:
            cleaned = []
            for o in options:
                o = o.strip()
                if o and o not in cleaned:
                    cleaned.append(o)
            attrs["options"] = cleaned
        if typ == Attribute.Type.CHOICE:
            current = attrs.get("options", [o.value for o in inst.options.all()] if inst else [])
            if not current:
                raise serializers.ValidationError({"options": "Добавьте хотя бы один вариант."})
        if inst:
            used = Product.objects.filter(brand=inst.brand, attributes__has_key=inst.code)
            if "type" in attrs and attrs["type"] != inst.type and used.exists():
                raise serializers.ValidationError({"type": "Тип нельзя менять: характеристика уже заполнена у товаров."})
            if inst.type == Attribute.Type.CHOICE and attrs.get("options") is not None:
                removed = {o.value for o in inst.options.all()} - set(attrs["options"])
                in_use = [v for v in removed if used.filter(**{f"attributes__{inst.code}": v}).exists()]
                if in_use:
                    raise serializers.ValidationError(
                        {"options": f"Нельзя удалить варианты, которые выбраны у товаров: {', '.join(sorted(in_use))}."}
                    )
        return attrs

    def _save_options(self, attr, options):
        if options is None:
            return
        existing = {o.value: o for o in attr.options.all()}
        for i, value in enumerate(options):
            if value in existing:
                o = existing.pop(value)
                if o.sort_order != i:
                    o.sort_order = i
                    o.save(update_fields=["sort_order"])
            else:
                AttributeOption.objects.create(attribute=attr, value=value, sort_order=i)
        AttributeOption.objects.filter(pk__in=[o.pk for o in existing.values()]).delete()

    @transaction.atomic
    def create(self, validated_data):
        options = validated_data.pop("options", None)
        attr = super().create(validated_data)
        self._save_options(attr, options)
        return attr

    @transaction.atomic
    def update(self, instance, validated_data):
        options = validated_data.pop("options", None)
        attr = super().update(instance, validated_data)
        self._save_options(attr, options)
        return attr


# ---------- категории ----------


class CategoryAttributeSerializer(serializers.Serializer):
    attribute = BrandRelatedField(model=Attribute)
    is_required = serializers.BooleanField(default=False)


class CategorySerializer(serializers.ModelSerializer):
    parent = BrandRelatedField(model=Category, allow_null=True, required=False)
    attributes = CategoryAttributeSerializer(many=True, required=False)
    products_count = serializers.IntegerField(read_only=True)

    class Meta:
        model = Category
        fields = ["id", "name", "slug", "parent", "sort_order", "attributes", "products_count"]
        extra_kwargs = {"slug": {"required": False, "allow_blank": True}}

    def to_representation(self, obj):
        data = super().to_representation(obj)
        data["attributes"] = [
            {"attribute": l.attribute_id, "is_required": l.is_required} for l in obj.category_attributes.all()
        ]
        return data

    def validate_slug(self, value):
        return _check_slug(Category, self, value)

    def validate_parent(self, parent):
        if parent and self.instance:
            if parent.id in descendant_ids(self.context["brand"], self.instance.id):
                raise serializers.ValidationError("Категорию нельзя вложить в саму себя или в её подкатегорию.")
        return parent

    def validate_attributes(self, items):
        ids = [i["attribute"].id for i in items]
        if len(ids) != len(set(ids)):
            raise serializers.ValidationError("Характеристика указана дважды.")
        return items

    def _save_links(self, cat, items):
        if items is None:
            return
        cat.category_attributes.all().delete()
        CategoryAttribute.objects.bulk_create(
            CategoryAttribute(category=cat, attribute=i["attribute"], is_required=i["is_required"], sort_order=n)
            for n, i in enumerate(items)
        )

    @transaction.atomic
    def create(self, validated_data):
        items = validated_data.pop("attributes", None)
        if not validated_data.get("slug"):
            validated_data["slug"] = unique_slug(Category, validated_data["brand"], validated_data["name"])
        cat = super().create(validated_data)
        self._save_links(cat, items)
        return cat

    @transaction.atomic
    def update(self, instance, validated_data):
        items = validated_data.pop("attributes", None)
        if "slug" in validated_data and not validated_data["slug"]:
            validated_data["slug"] = unique_slug(Category, instance.brand, validated_data.get("name", instance.name), instance.pk)
        cat = super().update(instance, validated_data)
        self._save_links(cat, items)
        return cat


def schema_payload(category):
    return [
        {
            "id": i.attribute.id,
            "code": i.attribute.code,
            "name": i.attribute.name,
            "type": i.attribute.type,
            "unit": i.attribute.unit,
            "is_filterable": i.attribute.is_filterable,
            "is_required": i.is_required,
            "options": [o.value for o in i.attribute.options.all()],
            "inherited_from": i.inherited_from.name if i.inherited_from else None,
        }
        for i in effective_schema(category)
    ]


# ---------- товары ----------


class ProductImageSerializer(serializers.ModelSerializer):
    url = serializers.SerializerMethodField()
    thumb_url = serializers.SerializerMethodField()

    class Meta:
        model = ProductImage
        fields = ["id", "url", "thumb_url", "is_main", "sort_order"]

    def get_url(self, obj):
        return media_url(self.context["brand"].slug, "images", obj.id)

    def get_thumb_url(self, obj):
        return media_url(self.context["brand"].slug, "images", obj.id, thumb=True)


class ProductFileSerializer(serializers.ModelSerializer):
    url = serializers.SerializerMethodField()
    uploaded_by_name = serializers.SerializerMethodField()

    class Meta:
        model = ProductFile
        fields = ["id", "title", "size", "url", "uploaded_by_name", "created_at"]

    def get_url(self, obj):
        return media_url(self.context["brand"].slug, "files", obj.id)

    def get_uploaded_by_name(self, obj):
        u = obj.uploaded_by
        return (u.get_full_name() or u.username) if u else None


class ProductListSerializer(serializers.ModelSerializer):
    category_name = serializers.CharField(source="category.name", read_only=True)
    unit_display = serializers.CharField(source="get_unit_display", read_only=True)
    thumb_url = serializers.SerializerMethodField()
    stock_total = serializers.DecimalField(max_digits=14, decimal_places=3, read_only=True, default=0)

    class Meta:
        model = Product
        fields = [
            "id", "sku", "barcode", "name", "category", "category_name", "unit", "unit_display",
            "price", "is_active", "thumb_url", "stock_total", "updated_at",
        ]

    def get_thumb_url(self, obj):
        imgs = list(obj.images.all())
        return media_url(self.context["brand"].slug, "images", imgs[0].id, thumb=True) if imgs else None


class ProductSerializer(serializers.ModelSerializer):
    category = BrandRelatedField(model=Category)
    category_name = serializers.CharField(source="category.name", read_only=True)
    category_path = serializers.SerializerMethodField()
    unit_display = serializers.CharField(source="get_unit_display", read_only=True)
    images = ProductImageSerializer(many=True, read_only=True)
    files = ProductFileSerializer(many=True, read_only=True)
    created_by_name = serializers.SerializerMethodField()
    updated_by_name = serializers.SerializerMethodField()

    class Meta:
        model = Product
        fields = [
            "id", "sku", "barcode", "name", "slug", "category", "category_name", "category_path",
            "unit", "unit_display", "price", "description", "attributes", "is_active",
            "images", "files", "created_by_name", "updated_by_name", "created_at", "updated_at",
        ]
        read_only_fields = ["created_at", "updated_at"]
        extra_kwargs = {
            "sku": {"required": False, "allow_blank": True},
            "barcode": {"required": False, "allow_blank": True},
            "slug": {"required": False, "allow_blank": True},
        }

    def get_category_path(self, obj):
        return category_path(obj.category)

    def _name(self, u):
        return (u.get_full_name() or u.username) if u else None

    def get_created_by_name(self, obj):
        return self._name(obj.created_by)

    def get_updated_by_name(self, obj):
        return self._name(obj.updated_by)

    def _unique(self, field, value, message):
        qs = Product.objects.filter(brand=self.context["brand"], **{field: value})
        if self.instance:
            qs = qs.exclude(pk=self.instance.pk)
        if qs.exists():
            raise serializers.ValidationError(message)

    def validate_sku(self, value):
        value = value.strip()
        if value:
            self._unique("sku", value, "Товар с таким артикулом уже есть.")
        return value  # пусто — артикул выдаст счётчик бренда

    def validate_slug(self, value):
        return _check_slug(Product, self, value)

    def validate_barcode(self, value):
        value = value.strip()
        if value:
            self._unique("barcode", value, "Товар с таким штрихкодом уже есть.")
        return value

    @transaction.atomic
    def create(self, validated_data):
        brand = validated_data["brand"]
        if not validated_data.get("sku"):
            validated_data["sku"] = next_sku(brand)
        if not validated_data.get("barcode"):
            validated_data["barcode"] = next_barcode(brand)
        if not validated_data.get("slug"):
            validated_data["slug"] = unique_slug(Product, brand, validated_data["name"])
        return super().create(validated_data)

    @transaction.atomic
    def update(self, instance, validated_data):
        # Очищенное поле — сгенерировать заново; слаг при смене названия сам не меняется (ссылки на сайте)
        if "sku" in validated_data and not validated_data["sku"]:
            validated_data["sku"] = next_sku(instance.brand)
        if "barcode" in validated_data and not validated_data["barcode"]:
            validated_data["barcode"] = next_barcode(instance.brand)
        if "slug" in validated_data and not validated_data["slug"]:
            validated_data["slug"] = unique_slug(Product, instance.brand, validated_data.get("name", instance.name), instance.pk)
        return super().update(instance, validated_data)

    def validate(self, attrs):
        category = attrs.get("category") or (self.instance.category if self.instance else None)
        if "attributes" in attrs or "category" in attrs:
            raw = attrs.get("attributes", self.instance.attributes if self.instance else {})
            attrs["attributes"] = validate_attributes(category, raw)
        return attrs
