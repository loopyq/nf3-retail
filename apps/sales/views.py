from django.db.models import Count, DecimalField, OuterRef, Q, Subquery, Sum
from django.db.models.functions import Coalesce
from django.utils.dateparse import parse_date
from rest_framework import mixins, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import PermissionDenied
from rest_framework.response import Response

from apps.brands.scoping import BrandMember, BrandScopedViewSetMixin, is_brand_admin
from apps.inventory import services as inv

from . import services
from .models import PaymentMethod, Sale, SalePayment, SaleReturn
from .serializers import CheckoutSerializer, ReturnInputSerializer, SaleListSerializer, return_payload, sale_payload


def _filter_docs(qs, p):
    if (v := p.get("location")) and v.isdigit():
        qs = qs.filter(location_id=int(v))
    if (v := p.get("seller")) and v.isdigit():
        qs = qs.filter(author_id=int(v))
    if p.get("payment_method") in PaymentMethod.values:
        # чек с оплатой этим способом, в том числе в составе смешанной
        qs = qs.filter(payments__method=p["payment_method"]).distinct() if qs.model is Sale else qs.filter(payment_method=p["payment_method"])
    if p.get("payment_method") == "mixed":
        qs = qs.filter(payment_method="mixed")
    if p.get("has_discount") == "true" and qs.model is Sale:
        qs = qs.filter(discount_total__gt=0)
    if p.get("has_comment") == "true":
        qs = qs.exclude(comment="")
    if p.get("status") in ("draft", "posted"):
        qs = qs.filter(status=p["status"])
    if d := parse_date(p.get("date_from") or ""):
        qs = qs.filter(date__date__gte=d)
    if d := parse_date(p.get("date_to") or ""):
        qs = qs.filter(date__date__lte=d)
    if q := (p.get("search") or "").strip():
        qs = qs.filter(Q(number__icontains=q) | Q(comment__icontains=q) | Q(lines__product__sku__iexact=q) | Q(lines__product__barcode=q)).distinct()
    return qs


class SaleViewSet(BrandScopedViewSetMixin, mixins.ListModelMixin, mixins.RetrieveModelMixin, viewsets.GenericViewSet):
    """Продажи: создание = checkout (сразу проведена), отмена — только админ и без возвратов."""

    queryset = Sale.objects.select_related("location", "author").prefetch_related("payments")
    permission_classes = [BrandMember]
    filter_backends = []

    def get_queryset(self):
        qs = super().get_queryset()
        if self.action == "list":
            returned = (
                SaleReturn.objects.filter(sale=OuterRef("pk"), status="posted")
                .values("sale").annotate(t=Sum("total")).values("t")
            )
            qs = _filter_docs(qs, self.request.query_params).annotate(
                lines_count=Count("lines", distinct=True),
                returned_total=Subquery(returned, output_field=DecimalField(max_digits=14, decimal_places=2)),
            )
        return qs.order_by("-date", "-id")

    def get_serializer_class(self):
        return SaleListSerializer

    def list(self, request, *args, **kwargs):
        resp = super().list(request, *args, **kwargs)
        # Итоги по всей выборке (а не по странице) — для подвала журнала
        base = _filter_docs(Sale.objects.filter(brand=request.brand), request.query_params).filter(status="posted")
        agg = base.aggregate(n=Count("id", distinct=True), total=Sum("total"), discount=Sum("discount_total"))
        returns = SaleReturn.objects.filter(sale__in=base.values("id"), status="posted").aggregate(t=Sum("total"))
        resp.data["summary"] = {
            "count": agg["n"] or 0,
            "total": str(agg["total"] or 0),
            "discount": str(agg["discount"] or 0),
            "returns": str(returns["t"] or 0),
            "by_payment": {
                r["method"]: str(r["t"])
                for r in SalePayment.objects.filter(sale__in=base.values("id")).values("method").annotate(t=Sum("amount")).order_by()
            },
            "with_discount": base.filter(discount_total__gt=0).count(),
        }
        return resp

    def retrieve(self, request, *args, **kwargs):
        return Response(sale_payload(self.get_object()))

    def create(self, request, *args, **kwargs):
        s = CheckoutSerializer(data=request.data, context=self.get_serializer_context())
        s.is_valid(raise_exception=True)
        sale = services.checkout(
            request.brand, request.user, **s.validated_data, allow_price_override=is_brand_admin(request)
        )
        return Response(sale_payload(sale), status=201)

    @action(detail=True, methods=["post"])
    def cancel(self, request, brand=None, pk=None):
        if not is_brand_admin(request):
            raise PermissionDenied("Отменить продажу может только администратор бренда.")
        return Response(sale_payload(services.cancel_sale(self.get_object())))


class SaleReturnViewSet(BrandScopedViewSetMixin, mixins.ListModelMixin, mixins.RetrieveModelMixin, viewsets.GenericViewSet):
    queryset = SaleReturn.objects.select_related("location", "author", "sale")
    permission_classes = [BrandMember]
    filter_backends = []

    def get_queryset(self):
        qs = super().get_queryset()
        if self.action == "list":
            qs = _filter_docs(qs, self.request.query_params)
            if (v := self.request.query_params.get("sale")) and v.isdigit():
                qs = qs.filter(sale_id=int(v))
        return qs.order_by("-date", "-id")

    def list(self, request, *args, **kwargs):
        page = self.paginate_queryset(self.filter_queryset(self.get_queryset()))
        return self.get_paginated_response([return_payload(r) for r in page])

    def retrieve(self, request, *args, **kwargs):
        return Response(return_payload(self.get_object()))

    def create(self, request, *args, **kwargs):
        s = ReturnInputSerializer(data=request.data, context=self.get_serializer_context())
        s.is_valid(raise_exception=True)
        d = s.validated_data
        ret = services.create_return(
            d["sale"], request.user, lines=d["lines"], reason=d["reason"],
            payment_method=d["payment_method"], comment=d["comment"],
        )
        return Response(return_payload(ret), status=201)

    @action(detail=True, methods=["post"])
    def cancel(self, request, brand=None, pk=None):
        if not is_brand_admin(request):
            raise PermissionDenied("Отменить возврат может только администратор бренда.")
        return Response(return_payload(inv.unpost(self.get_object())))
