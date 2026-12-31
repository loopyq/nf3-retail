"""Изоляция брендов.

Все эндпоинты бренда живут под /api/b/<brand>/. Здесь:
- BrandMember: определяет бренд из URL и членство пользователя; чужой бренд даёт 404, а не 403,
  чтобы не раскрывать само существование бренда;
- BrandAdminOrReadOnly / BrandAdmin: права роли;
- BrandScopedViewSetMixin: фильтрует queryset по бренду и подставляет его при создании;
- BrandRelatedField: FK в сериализаторах принимает только объекты своего бренда.
"""

from zoneinfo import ZoneInfo

from django.utils import timezone
from rest_framework import permissions, serializers
from rest_framework.exceptions import NotFound

from .models import Brand, Membership

SAFE = permissions.SAFE_METHODS


def resolve_brand(request, slug):
    """Возвращает (brand, role) или бросает NotFound. Кэшируется на request."""
    cached = getattr(request, "_brand_ctx", None)
    if cached and cached[0].slug == slug:
        return cached
    brand = Brand.objects.filter(slug=slug, is_active=True).first()
    if brand is None:
        raise NotFound("Бренд не найден.")
    user = request.user
    if user.is_superuser:
        role = Membership.Role.ADMIN
    else:
        m = Membership.objects.filter(user=user, brand=brand, is_active=True).only("role").first()
        if m is None:
            raise NotFound("Бренд не найден.")
        role = m.role
    request._brand_ctx = (brand, role)
    request.brand, request.brand_role = brand, role
    # Даты в API бренда — в его часовом поясе (сбрасывается middleware в конце запроса)
    timezone.activate(ZoneInfo(brand.timezone))
    return brand, role


class BrandMember(permissions.BasePermission):
    def has_permission(self, request, view):
        if not (request.user and request.user.is_authenticated):
            return False
        resolve_brand(request, view.kwargs["brand"])
        return True


class BrandAdmin(BrandMember):
    message = "Действие доступно только администратору бренда."

    def has_permission(self, request, view):
        return super().has_permission(request, view) and request.brand_role == Membership.Role.ADMIN


class BrandAdminOrReadOnly(BrandMember):
    message = "Изменять это может только администратор бренда."

    def has_permission(self, request, view):
        if not super().has_permission(request, view):
            return False
        return request.method in SAFE or request.brand_role == Membership.Role.ADMIN


class BrandAdminForDelete(BrandMember):
    """Сотрудник может создавать и править, удалять — только администратор."""

    message = "Удалять может только администратор бренда."

    def has_permission(self, request, view):
        if not super().has_permission(request, view):
            return False
        return request.method != "DELETE" or request.brand_role == Membership.Role.ADMIN


def is_brand_admin(request):
    return getattr(request, "brand_role", None) == Membership.Role.ADMIN


class BrandScopedViewSetMixin:
    """queryset фильтруется по бренду из URL; brand проставляется при создании."""

    brand_lookup = "brand"
    permission_classes = [BrandMember]

    def get_queryset(self):
        qs = super().get_queryset()
        return qs.filter(**{self.brand_lookup: self.request.brand})

    def perform_create(self, serializer):
        serializer.save(brand=self.request.brand)

    def get_serializer_context(self):
        ctx = super().get_serializer_context()
        ctx["brand"] = getattr(self.request, "brand", None)
        return ctx


class BrandRelatedField(serializers.PrimaryKeyRelatedField):
    """PrimaryKeyRelatedField, ограниченный объектами бренда из контекста.

    Объект чужого бренда для клиента выглядит как несуществующий ("does_not_exist").
    """

    def __init__(self, model=None, brand_lookup="brand", **kwargs):
        self.model = model
        self.brand_lookup = brand_lookup
        if not kwargs.get("read_only"):
            kwargs.setdefault("queryset", model.objects.none())
        super().__init__(**kwargs)

    def get_queryset(self):
        brand = self.context.get("brand")
        if brand is None:
            return self.model.objects.none()
        return self.model.objects.filter(**{self.brand_lookup: brand})
