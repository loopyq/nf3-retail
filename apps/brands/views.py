import re

from rest_framework import viewsets
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.catalog.codes import sku_prefix

from .models import TIMEZONES, Location, Membership
from .scoping import BrandAdmin, BrandAdminOrReadOnly, BrandScopedViewSetMixin
from .serializers import LocationSerializer, MemberSerializer


class LocationViewSet(BrandScopedViewSetMixin, viewsets.ModelViewSet):
    queryset = Location.objects.all()
    serializer_class = LocationSerializer
    permission_classes = [BrandAdminOrReadOnly]
    filterset_fields = ["kind", "is_active"]
    search_fields = ["name", "code", "address"]
    ordering_fields = ["sort_order", "name", "code"]
    pagination_class = None

    def perform_destroy(self, instance):
        # Склад с движениями удалить нельзя — только отключить. Проверка дополнится на этапе остатков.
        if hasattr(instance, "stock_moves") and instance.stock_moves.exists():
            raise ValidationError("По складу есть движения товара — его можно только отключить.")
        instance.delete()


class MemberViewSet(BrandScopedViewSetMixin, viewsets.ModelViewSet):
    queryset = Membership.objects.select_related("user")
    serializer_class = MemberSerializer
    permission_classes = [BrandAdmin]
    http_method_names = ["get", "post", "patch", "head", "options"]
    filterset_fields = ["role", "is_active"]
    search_fields = ["user__username", "user__first_name", "user__last_name"]
    ordering = ["user__last_name", "user__first_name", "user__username"]
    pagination_class = None


class BrandSettingsView(APIView):
    """Настройки бренда для его администратора. Название и код меняет только владелец системы."""

    permission_classes = [BrandAdminOrReadOnly]

    def _payload(self, b):
        return {
            "name": b.name,
            "slug": b.slug,
            "timezone": b.timezone,
            "timezones": [{"value": v, "label": l} for v, l in TIMEZONES],
            "sku_prefix": b.sku_prefix,
            "sku_prefix_effective": sku_prefix(b),
        }

    def get(self, request, brand):
        return Response(self._payload(request.brand))

    def patch(self, request, brand):
        b = request.brand
        tz = request.data.get("timezone")
        if tz is not None:
            if tz not in dict(TIMEZONES):
                raise ValidationError({"timezone": "Неизвестный часовой пояс."})
            b.timezone = tz
            b.save(update_fields=["timezone"])
        prefix = request.data.get("sku_prefix")
        if prefix is not None:
            prefix = str(prefix).strip().upper()
            if prefix and not re.fullmatch(r"[A-Z0-9]{1,8}-?", prefix):
                raise ValidationError({"sku_prefix": "До 8 латинских букв или цифр, можно дефис в конце: DEM-"})
            b.sku_prefix = prefix
            b.save(update_fields=["sku_prefix"])
        return Response(self._payload(b))
