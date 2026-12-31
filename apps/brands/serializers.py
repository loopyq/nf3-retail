from django.contrib.auth import get_user_model
from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import transaction
from rest_framework import serializers

from .models import Location, Membership

User = get_user_model()


class LocationSerializer(serializers.ModelSerializer):
    kind_display = serializers.CharField(source="get_kind_display", read_only=True)

    class Meta:
        model = Location
        fields = ["id", "kind", "kind_display", "code", "name", "address", "is_active", "sort_order"]
        extra_kwargs = {"code": {"required": False, "allow_blank": True}}

    def validate_code(self, value):
        value = (value or "").strip().upper()
        if not value:
            return value  # пусто — выдадим WH1/S1… при сохранении
        qs = Location.objects.filter(brand=self.context["brand"], code=value)
        if self.instance:
            qs = qs.exclude(pk=self.instance.pk)
        if qs.exists():
            raise serializers.ValidationError("Склад или точка с таким кодом уже есть.")
        return value

    @staticmethod
    def next_code(brand, kind):
        prefix = "WH" if kind == Location.Kind.WAREHOUSE else "S"
        taken = set(Location.objects.filter(brand=brand).values_list("code", flat=True))
        n = 1
        while f"{prefix}{n}" in taken:
            n += 1
        return f"{prefix}{n}"

    def create(self, validated_data):
        if not validated_data.get("code"):
            validated_data["code"] = self.next_code(validated_data["brand"], validated_data["kind"])
        return super().create(validated_data)

    def update(self, instance, validated_data):
        if "code" in validated_data and not validated_data["code"]:
            validated_data["code"] = instance.code  # очистили поле — оставляем прежний код
        return super().update(instance, validated_data)


def _check_password(password, user=None):
    try:
        validate_password(password, user)
    except DjangoValidationError as e:
        raise serializers.ValidationError({"password": list(e.messages)})


class MemberSerializer(serializers.ModelSerializer):
    """Сотрудник бренда. Создание заводит нового пользователя с логином и паролем."""

    username = serializers.CharField(source="user.username", max_length=150)
    first_name = serializers.CharField(source="user.first_name", max_length=150, required=False, allow_blank=True)
    last_name = serializers.CharField(source="user.last_name", max_length=150, required=False, allow_blank=True)
    password = serializers.CharField(write_only=True, required=False, min_length=8, trim_whitespace=False)
    role_display = serializers.CharField(source="get_role_display", read_only=True)
    last_login = serializers.DateTimeField(source="user.last_login", read_only=True)

    class Meta:
        model = Membership
        fields = [
            "id", "username", "first_name", "last_name", "password",
            "role", "role_display", "is_active", "last_login", "created_at",
        ]
        read_only_fields = ["created_at"]

    def validate(self, attrs):
        user_data = attrs.get("user", {})
        username = user_data.get("username")
        if self.instance is None:
            if not attrs.get("password"):
                raise serializers.ValidationError({"password": "Задайте пароль."})
            if User.objects.filter(username__iexact=username).exists():
                raise serializers.ValidationError({"username": "Этот логин уже занят."})
        elif username and username != self.instance.user.username:
            raise serializers.ValidationError({"username": "Логин изменить нельзя."})
        if attrs.get("password"):
            _check_password(attrs["password"], self.instance.user if self.instance else None)
        self._check_not_last_admin(attrs)
        return attrs

    def _check_not_last_admin(self, attrs):
        """Нельзя снять роль или отключить последнего активного администратора бренда."""
        m = self.instance
        if m is None or m.role != Membership.Role.ADMIN or not m.is_active:
            return
        demoted = attrs.get("role", m.role) != Membership.Role.ADMIN
        disabled = attrs.get("is_active", True) is False
        if not (demoted or disabled):
            return
        others = Membership.objects.filter(brand=m.brand, role=Membership.Role.ADMIN, is_active=True).exclude(pk=m.pk)
        if not others.exists():
            raise serializers.ValidationError("В бренде должен остаться хотя бы один активный администратор.")

    @transaction.atomic
    def create(self, validated_data):
        user_data = validated_data.pop("user")
        password = validated_data.pop("password")
        user = User(**user_data)
        user.set_password(password)
        user.save()
        return Membership.objects.create(user=user, **validated_data)

    @transaction.atomic
    def update(self, instance, validated_data):
        user_data = validated_data.pop("user", {})
        password = validated_data.pop("password", None)
        user = instance.user
        for f in ("first_name", "last_name"):
            if f in user_data:
                setattr(user, f, user_data[f])
        if password:
            user.set_password(password)
        user.save()
        return super().update(instance, validated_data)
