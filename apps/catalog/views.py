from decimal import Decimal

from django.db import transaction
from django.db.models import Count, Prefetch, Q, Sum
from django.shortcuts import get_object_or_404
from rest_framework import mixins, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import ValidationError
from rest_framework.parsers import FormParser, JSONParser, MultiPartParser
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.core.dates import local_iso
from apps.brands.scoping import BrandAdminForDelete, BrandAdminOrReadOnly, BrandMember, BrandScopedViewSetMixin, is_brand_admin
from rest_framework.exceptions import PermissionDenied

from .codes import next_barcode

from . import filters
from .media import check_file, check_image, make_thumbnail, protected_response
from .models import Attribute, Category, Product, ProductFile, ProductImage
from .schema import effective_schema
from .serializers import (
    AttributeSerializer,
    CategorySerializer,
    ProductFileSerializer,
    ProductImageSerializer,
    ProductListSerializer,
    ProductSerializer,
    schema_payload,
)


class AttributeViewSet(BrandScopedViewSetMixin, viewsets.ModelViewSet):
    queryset = Attribute.objects.prefetch_related("options").annotate(
        categories_count=Count("category_links", distinct=True)
    )
    serializer_class = AttributeSerializer
    permission_classes = [BrandAdminOrReadOnly]
    pagination_class = None
    filter_backends = []

    def perform_destroy(self, instance):
        if instance.category_links.exists():
            raise ValidationError("Характеристика используется в категориях — сначала уберите её оттуда.")
        instance.delete()


class CategoryViewSet(BrandScopedViewSetMixin, viewsets.ModelViewSet):
    queryset = Category.objects.prefetch_related("category_attributes").annotate(
        products_count=Count("products", distinct=True)
    )
    serializer_class = CategorySerializer
    permission_classes = [BrandAdminOrReadOnly]
    pagination_class = None
    filter_backends = []

    def perform_destroy(self, instance):
        if instance.children.exists():
            raise ValidationError("В категории есть подкатегории — сначала перенесите или удалите их.")
        if instance.products.exists():
            raise ValidationError("В категории есть товары — сначала перенесите их в другую категорию.")
        instance.delete()

    @action(detail=True, methods=["get"])
    def schema(self, request, brand=None, pk=None):
        return Response(schema_payload(self.get_object()))


class ProductViewSet(BrandScopedViewSetMixin, viewsets.ModelViewSet):
    queryset = Product.objects.select_related("category", "created_by", "updated_by")
    permission_classes = [BrandAdminForDelete]
    filter_backends = []

    def get_serializer_class(self):
        return ProductListSerializer if self.action == "list" else ProductSerializer

    def get_queryset(self):
        qs = super().get_queryset()
        if self.action == "list":
            return qs.annotate(
                stock_total=Sum("stocks__quantity", filter=Q(stocks__location__is_active=True))
            ).prefetch_related(Prefetch("images", queryset=ProductImage.objects.order_by("-is_main", "sort_order", "id")))
        return qs.prefetch_related("images", "files__uploaded_by")

    def filter_queryset(self, qs):
        if self.action != "list":
            return qs
        p, brand = self.request.query_params, self.request.brand
        qs = filters.apply_base_filters(qs, p, brand)
        qs, fuzzy = filters.apply_search(qs, p)
        qs = filters.apply_attribute_filters(qs, p, brand)
        return filters.apply_ordering(qs, p, fuzzy)

    def perform_create(self, serializer):
        serializer.save(brand=self.request.brand, created_by=self.request.user, updated_by=self.request.user)

    def perform_update(self, serializer):
        serializer.save(updated_by=self.request.user)

    @action(detail=False, methods=["get", "post"], url_path="assign-barcodes")
    def assign_barcodes(self, request, brand=None):
        """GET — сколько активных товаров без штрихкода; POST (админ) — присвоить им EAN-13."""
        missing = Product.objects.filter(brand=request.brand, barcode="")
        if request.method == "GET":
            return Response({"missing": missing.count()})
        if not is_brand_admin(request):
            raise PermissionDenied("Присвоить штрихкоды может только администратор бренда.")
        n = 0
        with transaction.atomic():
            for p in missing.select_for_update():
                p.barcode = next_barcode(request.brand)
                p.save(update_fields=["barcode", "updated_at"])
                n += 1
        return Response({"assigned": n, "missing": 0})

    @action(detail=False, methods=["get"])
    def facets(self, request, brand=None):
        cat_id = request.query_params.get("category")
        if not (cat_id and cat_id.isdigit()):
            return Response([])
        category = get_object_or_404(Category, pk=cat_id, brand=request.brand)
        qs = Product.objects.filter(brand=request.brand)
        qs = filters.apply_base_filters(qs, request.query_params, request.brand)
        qs, _ = filters.apply_search(qs, request.query_params)
        return Response(filters.facets(qs, effective_schema(category)))

    @action(detail=True, methods=["get"])
    def history(self, request, brand=None, pk=None):
        product = self.get_object()
        labels = {
            "sku": "Артикул", "barcode": "Штрихкод", "name": "Наименование", "category": "Категория",
            "unit": "Единица", "price": "Цена", "description": "Описание", "attributes": "Характеристики",
            "is_active": "Активен",
        }
        records = list(product.history.select_related("history_user").order_by("-history_date")[:51])
        out = []
        for i, rec in enumerate(records[:50]):
            prev = records[i + 1] if i + 1 < len(records) else None
            changes = []
            if prev is not None:
                for ch in rec.diff_against(prev).changes:
                    if ch.field not in labels:
                        continue
                    old, new = ch.old, ch.new
                    if ch.field == "category":
                        old = Category.objects.filter(pk=old).values_list("name", flat=True).first()
                        new = Category.objects.filter(pk=new).values_list("name", flat=True).first()
                    if isinstance(old, Decimal) or isinstance(new, Decimal):
                        old, new = (None if old is None else str(old)), (None if new is None else str(new))
                    if ch.field in ("attributes", "description"):
                        old = new = None  # содержимое длинное — показываем только факт изменения
                    changes.append({"field": ch.field, "label": labels[ch.field], "old": old, "new": new})
            u = rec.history_user
            out.append({
                "date": local_iso(rec.history_date),
                "user": (u.get_full_name() or u.username) if u else None,
                "type": {"+": "created", "~": "changed", "-": "deleted"}[rec.history_type],
                "changes": changes,
            })
        return Response([r for r in out if r["type"] != "changed" or r["changes"]])


class _ProductChildMixin(BrandScopedViewSetMixin):
    """Фото и файлы товара: /products/<product_pk>/images|files/."""

    brand_lookup = "product__brand"
    permission_classes = [BrandMember]
    pagination_class = None
    filter_backends = []
    parser_classes = [MultiPartParser, FormParser, JSONParser]

    def get_product(self):
        return get_object_or_404(Product, pk=self.kwargs["product_pk"], brand=self.request.brand)

    def get_queryset(self):
        return super().get_queryset().filter(product_id=self.kwargs["product_pk"])


class ProductImageViewSet(_ProductChildMixin, mixins.ListModelMixin, mixins.DestroyModelMixin, viewsets.GenericViewSet):
    queryset = ProductImage.objects.all()
    serializer_class = ProductImageSerializer

    @transaction.atomic
    def create(self, request, brand=None, product_pk=None):
        product = self.get_product()
        uploads = request.FILES.getlist("image")
        if not uploads:
            raise ValidationError({"image": "Выберите фото."})
        if len(uploads) > 20:
            raise ValidationError({"image": "За раз можно загрузить не больше 20 фото."})
        for up in uploads:
            check_image(up)
        has_main = product.images.filter(is_main=True).exists()
        last = product.images.count()
        created = []
        for n, up in enumerate(uploads):
            img = ProductImage(product=product, is_main=not has_main and n == 0, sort_order=last + n)
            img.image.save(up.name, up, save=False)
            img.thumbnail.save("thumb.jpg", make_thumbnail(img.image), save=False)
            img.save()
            created.append(img)
        return Response(self.get_serializer(created, many=True).data, status=201)

    @action(detail=True, methods=["post"], url_path="make-main")
    def make_main(self, request, brand=None, product_pk=None, pk=None):
        img = self.get_object()
        with transaction.atomic():
            ProductImage.objects.filter(product_id=img.product_id).update(is_main=False)
            img.is_main = True
            img.save(update_fields=["is_main"])
        return Response(self.get_serializer(img).data)

    def perform_destroy(self, instance):
        was_main, product_id = instance.is_main, instance.product_id
        instance.image.delete(save=False)
        instance.thumbnail.delete(save=False)
        instance.delete()
        if was_main:
            nxt = ProductImage.objects.filter(product_id=product_id).order_by("sort_order", "id").first()
            if nxt:
                nxt.is_main = True
                nxt.save(update_fields=["is_main"])


class ProductFileViewSet(_ProductChildMixin, mixins.ListModelMixin, mixins.DestroyModelMixin, viewsets.GenericViewSet):
    queryset = ProductFile.objects.select_related("uploaded_by")
    serializer_class = ProductFileSerializer

    def create(self, request, brand=None, product_pk=None):
        product = self.get_product()
        up = request.FILES.get("file")
        if up is None:
            raise ValidationError({"file": "Выберите файл."})
        check_file(up)
        title = (request.data.get("title") or up.name).strip()[:255]
        f = ProductFile(product=product, title=title, size=up.size, uploaded_by=request.user)
        f.file.save(up.name, up, save=False)
        f.save()
        return Response(self.get_serializer(f).data, status=201)

    def perform_destroy(self, instance):
        instance.file.delete(save=False)
        instance.delete()


class MediaView(APIView):
    """Закрытая отдача: права проверяет Django, байты отдаёт nginx."""

    permission_classes = [BrandMember]

    def get(self, request, brand, kind, pk):
        if kind == "images":
            img = get_object_or_404(ProductImage, pk=pk, product__brand=request.brand)
            field = img.thumbnail if request.query_params.get("thumb") and img.thumbnail else img.image
            return protected_response(field)
        if kind == "files":
            f = get_object_or_404(ProductFile, pk=pk, product__brand=request.brand)
            return protected_response(f.file, download_name=f.title)
        return Response(status=404)
