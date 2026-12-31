from django.conf import settings
from django.db import models


TIMEZONES = [
    ("Europe/Kaliningrad", "Калининград (UTC+2)"),
    ("Europe/Moscow", "Москва (UTC+3)"),
    ("Europe/Samara", "Самара (UTC+4)"),
    ("Asia/Yekaterinburg", "Екатеринбург (UTC+5)"),
    ("Asia/Omsk", "Омск (UTC+6)"),
    ("Asia/Novosibirsk", "Новосибирск (UTC+7)"),
    ("Asia/Krasnoyarsk", "Красноярск (UTC+7)"),
    ("Asia/Irkutsk", "Иркутск (UTC+8)"),
    ("Asia/Yakutsk", "Якутск (UTC+9)"),
    ("Asia/Vladivostok", "Владивосток (UTC+10)"),
    ("Asia/Magadan", "Магадан (UTC+11)"),
    ("Asia/Kamchatka", "Камчатка (UTC+12)"),
]


class Brand(models.Model):
    """Бренд — отдельный бизнес. Все данные других приложений привязаны к бренду и не пересекаются."""

    name = models.CharField("Название", max_length=200)
    # Даты документов и отчёты по дням считаются в поясе бренда
    timezone = models.CharField("Часовой пояс", max_length=40, choices=TIMEZONES, default="Europe/Moscow")
    # Префикс автоматических артикулов; пусто — первые буквы кода бренда («DEM-»)
    sku_prefix = models.CharField("Префикс артикула", max_length=10, blank=True)
    slug = models.SlugField("Код в адресе", max_length=50, unique=True)
    is_active = models.BooleanField("Активен", default=True)
    created_at = models.DateTimeField("Создан", auto_now_add=True)

    class Meta:
        ordering = ["name"]
        verbose_name = "Бренд"
        verbose_name_plural = "Бренды"

    def __str__(self):
        return self.name


class Membership(models.Model):
    class Role(models.TextChoices):
        ADMIN = "admin", "Администратор"
        EMPLOYEE = "employee", "Сотрудник"

    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="memberships")
    brand = models.ForeignKey(Brand, on_delete=models.CASCADE, related_name="memberships")
    role = models.CharField("Роль", max_length=20, choices=Role.choices, default=Role.EMPLOYEE)
    is_active = models.BooleanField("Активен", default=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        # Сотрудник работает только в одном бренде (владелец системы видит все бренды без членства)
        constraints = [models.UniqueConstraint(fields=["user"], name="uniq_membership_one_brand_per_user")]
        verbose_name = "Участник бренда"
        verbose_name_plural = "Участники бренда"

    def __str__(self):
        return f"{self.user} @ {self.brand} ({self.get_role_display()})"

    def clean(self):
        from django.core.exceptions import ValidationError

        if self.user_id:
            other = Membership.objects.filter(user_id=self.user_id).exclude(pk=self.pk).select_related("brand").first()
            if other:
                raise ValidationError({"user": f"Пользователь уже работает в бренде «{other.brand.name}». Один сотрудник — один бренд."})
            if self.user.is_superuser:
                raise ValidationError({"user": "Владелец системы видит все бренды и без участия — добавлять его не нужно."})


class Location(models.Model):
    """Склад или точка продаж. Остатки ведутся у обоих, продавать можно только с точки."""

    class Kind(models.TextChoices):
        WAREHOUSE = "warehouse", "Склад"
        STORE = "store", "Точка продаж"

    brand = models.ForeignKey(Brand, on_delete=models.CASCADE, related_name="locations")
    kind = models.CharField("Тип", max_length=20, choices=Kind.choices)
    code = models.CharField("Код", max_length=30)
    name = models.CharField("Название", max_length=200)
    address = models.CharField("Адрес", max_length=300, blank=True)
    is_active = models.BooleanField("Активен", default=True)
    sort_order = models.PositiveIntegerField("Порядок", default=0)

    class Meta:
        ordering = ["sort_order", "name"]
        constraints = [models.UniqueConstraint(fields=["brand", "code"], name="uniq_location_brand_code")]
        verbose_name = "Склад / точка"
        verbose_name_plural = "Склады и точки"

    def __str__(self):
        return self.name
