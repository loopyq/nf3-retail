from decimal import Decimal, InvalidOperation

from django.db import transaction
from django.db.models import Count, Exists, F, OuterRef, Q, Sum
from django.utils.dateparse import parse_date
from rest_framework import viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.brands.models import Location
from apps.brands.scoping import BrandMember, BrandScopedViewSetMixin, is_brand_admin
from apps.catalog.models import Product
from apps.catalog.schema import descendant_ids
from apps.core.dates import local_iso
from apps.core.pagination import Pagination

from . import services
from .models import Inventory, Receipt, Stock, StockMove, Transfer, TransferLine, WriteOff
from .serializers import (
    DocumentListSerializer,
    InventoryListSerializer,
    InventorySerializer,
    ReceiptSerializer,
    TransferListSerializer,
    TransferSerializer,
    WriteOffSerializer,
    user_name,
)


class DocumentViewSet(BrandScopedViewSetMixin, viewsets.ModelViewSet):
    """Общий журнал документа: черновики правятся, проведённые — только отменой проведения.

    Удалить черновик может администратор или автор. Отменить проведение — только администратор.
    """

    permission_classes = [BrandMember]
    filter_backends = []
    list_location_field = "location"

    def get_queryset(self):
        qs = super().get_queryset().select_related("author", "posted_by", self.list_location_field)
        if self.action == "list":
            qs = self.list_annotate(qs)
            p = self.request.query_params
            statuses = {c[0] for c in qs.model._meta.get_field("status").choices}
            if p.get("status") in statuses:
                qs = qs.filter(status=p["status"])
            if (loc := p.get("location")) and loc.isdigit():
                qs = qs.filter(self.location_q(int(loc)))
            if d := parse_date(p.get("date_from") or ""):
                qs = qs.filter(date__date__gte=d)
            if d := parse_date(p.get("date_to") or ""):
                qs = qs.filter(date__date__lte=d)
            if q := (p.get("search") or "").strip():
                qs = qs.filter(Q(number__icontains=q) | Q(comment__icontains=q) | Q(lines__product__sku__iexact=q)).distinct()
        return qs.order_by("-date", "-id")

    def location_q(self, loc_id):
        return Q(**{f"{self.list_location_field}_id": loc_id})

    def list_annotate(self, qs):
        return qs.annotate(lines_count=Count("lines"), total_quantity=Sum("lines__quantity"))

    def get_serializer_class(self):
        return DocumentListSerializer if self.action == "list" else self.serializer_class

    def perform_create(self, serializer):
        serializer.save(brand=self.request.brand, author=self.request.user)

    def perform_destroy(self, doc):
        if doc.status != "draft":
            raise ValidationError({"detail": "Проведённый документ удалить нельзя. Сначала отмените проведение."})
        if not (is_brand_admin(self.request) or doc.author_id == self.request.user.id):
            raise PermissionDenied("Удалить черновик может его автор или администратор.")
        doc.delete()

    def _detail(self, doc):
        return Response(self.serializer_class(doc, context=self.get_serializer_context()).data)

    @action(detail=True, methods=["post"], url_path="post")
    def post_doc(self, request, brand=None, pk=None):
        return self._detail(services.post(self.get_object(), request.user))

    @action(detail=True, methods=["post"], url_path="unpost")
    def unpost_doc(self, request, brand=None, pk=None):
        if not is_brand_admin(request):
            raise PermissionDenied("Отменить проведение может только администратор бренда.")
        return self._detail(services.unpost(self.get_object()))


class ReceiptViewSet(DocumentViewSet):
    queryset = Receipt.objects.all()
    serializer_class = ReceiptSerializer


class WriteOffViewSet(DocumentViewSet):
    queryset = WriteOff.objects.all()
    serializer_class = WriteOffSerializer


class TransferViewSet(DocumentViewSet):
    """Перемещение: ship → receive. Отменить отправку — автор или админ; отменить приёмку — админ."""

    queryset = Transfer.objects.select_related("destination", "shipped_by", "received_by")
    serializer_class = TransferSerializer
    list_location_field = "source"

    def get_queryset(self):
        qs = super().get_queryset()
        if self.action == "list":
            qs = qs.annotate(total_received=Sum("lines__quantity_received"))
            p = self.request.query_params
            if (v := p.get("destination")) and v.isdigit():
                qs = qs.filter(destination_id=int(v))
            if (v := p.get("source")) and v.isdigit():
                qs = qs.filter(source_id=int(v))
        return qs

    def location_q(self, loc_id):
        return Q(source_id=loc_id) | Q(destination_id=loc_id)

    def get_serializer_class(self):
        return TransferListSerializer if self.action == "list" else TransferSerializer

    def post_doc(self, request, brand=None, pk=None):
        raise ValidationError({"detail": "Перемещение не проводится — его отправляют и принимают."})

    def unpost_doc(self, request, brand=None, pk=None):
        raise ValidationError({"detail": "Перемещение не проводится — его отправляют и принимают."})

    def _author_or_admin(self, doc, what):
        if not (is_brand_admin(self.request) or doc.author_id == self.request.user.id):
            raise PermissionDenied(f"{what} может автор перемещения или администратор.")

    @action(detail=True, methods=["post"])
    def ship(self, request, brand=None, pk=None):
        return self._detail(services.ship(self.get_object(), request.user))

    @action(detail=True, methods=["post"])
    def receive(self, request, brand=None, pk=None):
        received = {}
        items = request.data.get("lines", []) if isinstance(request.data, dict) else []
        for item in items:
            pid, q = item.get("product"), _dec(item.get("quantity_received"))
            if not isinstance(pid, int) or q is None:
                raise ValidationError({"detail": "Неверные данные приёмки."})
            received[pid] = q
        return self._detail(services.receive(self.get_object(), request.user, received))

    @action(detail=True, methods=["post"], url_path="cancel-shipment")
    def cancel_shipment(self, request, brand=None, pk=None):
        doc = self.get_object()
        self._author_or_admin(doc, "Отменить отправку")
        return self._detail(services.cancel_shipment(doc))

    @action(detail=True, methods=["post"], url_path="cancel-receipt")
    def cancel_receipt(self, request, brand=None, pk=None):
        if not is_brand_admin(request):
            raise PermissionDenied("Отменить приёмку может только администратор бренда.")
        return self._detail(services.cancel_receipt(self.get_object()))

    @action(detail=False, methods=["get", "post"])
    def replenish(self, request, brand=None):
        """GET ?destination=&source= — план пополнения точки; POST {destination, source?} — черновики, по одному на отправителя."""
        data = request.query_params if request.method == "GET" else request.data
        locs = {l.id: l for l in Location.objects.filter(brand=request.brand, is_active=True)}

        def loc(key):
            v = data.get(key)
            v = int(v) if isinstance(v, int) or (isinstance(v, str) and v.isdigit()) else None
            return locs.get(v) if v else None

        dst, src = loc("destination"), loc("source")
        if dst is None:
            raise ValidationError({"destination": "Выберите, какую точку пополнить."})
        lines, uncovered = services.plan_replenishment(request.brand, dst, source=src)
        if request.method == "GET":
            def row(x, with_source=True):
                p = x["product"]
                out = {"product": p.id, "sku": p.sku, "name": p.name, "unit_display": p.get_unit_display(),
                       "have": str(x["have"]), "min": str(x["min"]), "in_transit": str(x["in_transit"]), "need": str(x["need"])}
                if with_source:
                    out.update(source=x["source"].id, source_name=x["source"].name, source_kind=x["source"].kind, quantity=str(x["quantity"]))
                else:
                    out.update(missing=str(x["missing"]))
                return out

            return Response({
                "destination": dst.id, "destination_name": dst.name,
                "lines": [row(x) for x in lines], "uncovered": [row(x, False) for x in uncovered],
            })
        if not lines:
            raise ValidationError({"detail": "Пополнять нечего или неоткуда — проверьте план.", "code": "nothing_to_transfer"})
        by_source = {}
        for x in lines:
            by_source.setdefault(x["source"].id, []).append(x)
        created = []
        with transaction.atomic():
            for sid, items in by_source.items():
                doc = Transfer.objects.create(
                    brand=request.brand, number=services.next_number(request.brand, Transfer), source=locs[sid], destination=dst,
                    author=request.user, comment="Пополнение до минимальных остатков",
                )
                TransferLine.objects.bulk_create(TransferLine(document=doc, product=x["product"], quantity=x["quantity"]) for x in items)
                created.append({"id": doc.id, "number": doc.number, "source_name": locs[sid].name, "lines": len(items)})
        return Response({"transfers": created, "uncovered": len(uncovered)}, status=201)

    @action(detail=False, methods=["post"], url_path="from-shortage")
    def from_shortage(self, request, brand=None):
        """Черновик перемещения: пополнить получателя до минимальных остатков со склада-отправителя."""
        locs = {l.id: l for l in Location.objects.filter(brand=request.brand, is_active=True)}
        src, dst = locs.get(request.data.get("source")), locs.get(request.data.get("destination"))
        if not src or not dst:
            raise ValidationError({"detail": "Выберите склад-отправитель и получателя."})
        if src.id == dst.id:
            raise ValidationError({"detail": "Склад-получатель должен отличаться от отправителя."})
        plan = services.plan_from_shortage(request.brand, src, dst)
        if not plan:
            raise ValidationError({
                "detail": f"Пополнять нечего: на «{dst.name}» нет товаров ниже минимума, "
                f"которые есть на «{src.name}» (учтено и то, что уже в пути).",
                "code": "nothing_to_transfer",
            })
        with transaction.atomic():
            doc = Transfer.objects.create(
                brand=request.brand, number=services.next_number(request.brand, Transfer),
                source=src, destination=dst, author=request.user,
                comment="Сформировано по нехватке до минимальных остатков",
            )
            TransferLine.objects.bulk_create(TransferLine(document=doc, product=p, quantity=q) for p, q in plan)
        return Response(TransferSerializer(doc, context=self.get_serializer_context()).data, status=201)


# ---------- остатки ----------


def _dec(v):
    try:
        return Decimal(str(v).replace(",", "."))
    except (InvalidOperation, TypeError):
        return None


class StockMatrixView(APIView):
    """Матрица «товар × склады». Параметры: search, category, location (только этот склад в условиях),
    only_low (ниже минимума), only_nonzero, include_inactive, ids (список id товаров), page, page_size."""

    permission_classes = [BrandMember]

    def get(self, request, brand):
        b, p = request.brand, request.query_params
        locations = list(Location.objects.filter(brand=b, is_active=True).order_by("sort_order", "name"))
        loc_ids = [l.id for l in locations]
        loc = int(p["location"]) if (p.get("location") or "").isdigit() else None
        scope = {"location_id": loc} if loc else {"location_id__in": loc_ids}

        qs = Product.objects.filter(brand=b).select_related("category")
        if p.get("include_inactive") != "true":
            qs = qs.filter(is_active=True)
        if (cat := p.get("category")) and cat.isdigit():
            qs = qs.filter(category_id__in=descendant_ids(b, int(cat)))
        if q := (p.get("search") or "").strip():
            qs = qs.filter(Q(name__icontains=q) | Q(sku__icontains=q) | Q(barcode=q))
        if ids := p.get("ids"):
            qs = qs.filter(id__in=[int(x) for x in ids.split(",") if x.isdigit()][:500])
        if p.get("only_low") == "true":
            low = Stock.objects.filter(product=OuterRef("pk"), min_quantity__gt=0, quantity__lt=F("min_quantity"), **scope)
            qs = qs.filter(Exists(low))
        if p.get("only_nonzero") == "true":
            qs = qs.filter(Exists(Stock.objects.filter(product=OuterRef("pk"), quantity__gt=0, **scope)))
        qs = qs.annotate(
            total=Sum("stocks__quantity", filter=Q(stocks__location_id__in=loc_ids))
        ).order_by("name", "id")

        paginator = Pagination()
        page = paginator.paginate_queryset(qs, request, view=self)
        stocks = {}
        page_ids = [x.id for x in page]
        for s in Stock.objects.filter(product_id__in=page_ids, location_id__in=loc_ids):
            stocks.setdefault(s.product_id, {})[s.location_id] = {
                "quantity": str(s.quantity),
                "min_quantity": str(s.min_quantity),
                "low": s.min_quantity > 0 and s.quantity < s.min_quantity,
            }
        for (loc_id, pid), q in services.in_transit(b, destination_ids=loc_ids, product_ids=page_ids).items():
            cell = stocks.setdefault(pid, {}).setdefault(
                loc_id, {"quantity": "0.000", "min_quantity": "0.000", "low": False}
            )
            cell["in_transit"] = str(q)
        resp = paginator.get_paginated_response([
            {
                "id": x.id, "sku": x.sku, "barcode": x.barcode, "name": x.name, "unit_display": x.get_unit_display(), "unit": x.unit,
                "category_name": x.category.name, "price": str(x.price), "is_active": x.is_active,
                "total": str(x.total or 0), "stocks": stocks.get(x.id, {}),
            }
            for x in page
        ])
        resp.data["locations"] = [{"id": l.id, "code": l.code, "name": l.name, "kind": l.kind} for l in locations]
        return resp


class ProductStockView(APIView):
    """Остатки товара по всем складам бренда + установка минимумов."""

    permission_classes = [BrandMember]

    def _product(self, request, pk):
        p = Product.objects.filter(brand=request.brand, pk=pk).first()
        if p is None:
            from rest_framework.exceptions import NotFound

            raise NotFound()
        return p

    def get(self, request, brand, pk):
        product = self._product(request, pk)
        stocks = {s.location_id: s for s in Stock.objects.filter(product=product)}
        transit = {loc: q for (loc, _), q in services.in_transit(request.brand, product_ids=[product.id]).items()}
        out = []
        for l in Location.objects.filter(brand=request.brand).order_by("sort_order", "name"):
            s = stocks.get(l.id)
            if not l.is_active and (s is None or s.quantity == 0):
                continue
            q = s.quantity if s else Decimal(0)
            m = s.min_quantity if s else Decimal(0)
            out.append({
                "location": l.id, "location_name": l.name, "kind": l.kind, "is_active": l.is_active,
                "quantity": str(q), "min_quantity": str(m), "low": m > 0 and q < m,
                "in_transit": str(transit.get(l.id, Decimal(0))),
            })
        return Response(out)

    @transaction.atomic
    def patch(self, request, brand, pk):
        """[{location, min_quantity}] — минимальные остатки товара по складам."""
        product = self._product(request, pk)
        items = request.data if isinstance(request.data, list) else []
        valid_locs = set(Location.objects.filter(brand=request.brand).values_list("id", flat=True))
        for it in items:
            loc, m = it.get("location"), _dec(it.get("min_quantity"))
            if loc not in valid_locs:
                raise ValidationError({"detail": "Склад не найден."})
            if m is None or m < 0:
                raise ValidationError({"detail": "Минимальный остаток должен быть числом не меньше нуля."})
            s, _ = Stock.objects.select_for_update().get_or_create(
                brand=request.brand, location_id=loc, product=product
            )
            s.min_quantity = m
            s.save(update_fields=["min_quantity"])
        return self.get(request, brand, pk)


# Путь раздела фронтенда для ссылки из журнала движений
DOC_LINKS = {"receipt": "docs/receipts", "writeoff": "docs/writeoffs", "transfer_out": "docs/transfers",
             "transfer_in": "docs/transfers", "inventory": "docs/inventories", "sale": "sales", "return": "sales/returns"}
DOC_TITLES = {"receipt": "Оприходование", "writeoff": "Списание", "transfer_out": "Перемещение, отправка",
              "transfer_in": "Перемещение, приёмка", "inventory": "Инвентаризация", "sale": "Продажа", "return": "Возврат"}


class StockMovesView(APIView):
    """Движения по товару и/или складу: ?product=&location=&page="""

    permission_classes = [BrandMember]

    def get(self, request, brand):
        p = request.query_params
        qs = StockMove.objects.filter(brand=request.brand).select_related("location", "product")
        if (v := p.get("product")) and v.isdigit():
            qs = qs.filter(product_id=int(v))
        if (v := p.get("location")) and v.isdigit():
            qs = qs.filter(location_id=int(v))
        qs = qs.order_by("-moved_at", "-id")
        paginator = Pagination()
        page = paginator.paginate_queryset(qs, request, view=self)
        return paginator.get_paginated_response([
            {
                "id": m.id, "moved_at": local_iso(m.moved_at), "location_name": m.location.name,
                "product": m.product_id, "sku": m.product.sku, "name": m.product.name,
                "quantity": str(m.quantity), "doc_type": m.doc_type, "doc_title": DOC_TITLES.get(m.doc_type, m.doc_type),
                "doc_path": DOC_LINKS.get(m.doc_type), "doc_id": m.doc_id, "doc_number": m.doc_number,
            }
            for m in page
        ])


class InventoryViewSet(DocumentViewSet):
    """Инвентаризация: шапка через CRUD, подсчёт — действиями (каждый скан сразу на сервере)."""

    queryset = Inventory.objects.all()
    serializer_class = InventorySerializer

    def list_annotate(self, qs):
        return qs.annotate(
            lines_count=Count("lines"),
            counted_count=Count("lines", filter=Q(lines__quantity_counted__isnull=False)),
            surplus=Sum("lines__difference", filter=Q(lines__difference__gt=0)),
            shortage=Sum("lines__difference", filter=Q(lines__difference__lt=0)),
        )

    def get_serializer_class(self):
        return InventoryListSerializer if self.action == "list" else InventorySerializer

    def _product(self, request):
        pid = request.data.get("product")
        p = Product.objects.filter(brand=request.brand, pk=pid).first() if isinstance(pid, int) else None
        if p is None:
            raise ValidationError({"product": "Товар не найден."})
        return p

    @action(detail=True, methods=["post"])
    def fill(self, request, brand=None, pk=None):
        """Добавить товары склада с текущим учётом (only_nonzero — только с ненулевым остатком)."""
        inv = self.get_object()
        cat = request.data.get("category")
        cats = descendant_ids(request.brand, cat) if isinstance(cat, int) else None
        added = services.inventory_fill(inv, only_nonzero=request.data.get("only_nonzero", True) is not False, category_ids=cats)
        data = self.serializer_class(Inventory.objects.get(pk=inv.pk), context=self.get_serializer_context()).data
        data["added"] = added
        return Response(data)

    @action(detail=True, methods=["post"])
    def count(self, request, brand=None, pk=None):
        """{product, quantity, op: add|set}. quantity=null с op=set — пометить «не посчитано»."""
        inv = self.get_object()
        product = self._product(request)
        op = request.data.get("op", "add")
        if op not in ("add", "set"):
            raise ValidationError({"op": "Ожидается add или set."})
        raw = request.data.get("quantity", 1 if op == "add" else None)
        q = None if raw in (None, "") else _dec(raw)
        if raw not in (None, "") and q is None:
            raise ValidationError({"quantity": "Нужно число."})
        if q is None and op == "add":
            raise ValidationError({"quantity": "Нужно число."})
        if q is not None and product.unit in ("pcs", "pack", "set") and q != q.to_integral_value():
            raise ValidationError({"quantity": f"Для «{product.get_unit_display()}» количество должно быть целым."})
        line = services.inventory_count(inv, product, quantity=q, op=op)
        line.product = product
        book = Stock.objects.filter(location_id=inv.location_id, product=product).values_list("quantity", flat=True).first()
        from .serializers import inventory_line_payload

        return Response(inventory_line_payload(line, book or Decimal(0)))

    @action(detail=True, methods=["post"], url_path="remove-line")
    def remove_line(self, request, brand=None, pk=None):
        inv = self.get_object()
        if inv.status != "draft":
            raise ValidationError({"detail": "Инвентаризация уже проведена."})
        inv.lines.filter(product_id=request.data.get("product")).delete()
        return Response(status=204)

    @action(detail=True, methods=["post"], url_path="post")
    def post_doc(self, request, brand=None, pk=None):
        inv = services.inventory_post(self.get_object(), request.user, confirm_changed=bool(request.data.get("confirm_changed")))
        return self._detail(inv)

    @action(detail=True, methods=["post"], url_path="unpost")
    def unpost_doc(self, request, brand=None, pk=None):
        if not is_brand_admin(request):
            raise PermissionDenied("Отменить проведение может только администратор бренда.")
        return self._detail(services.inventory_unpost(self.get_object()))
