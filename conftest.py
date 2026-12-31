import pytest
from django.contrib.auth import get_user_model
from rest_framework.test import APIClient

from apps.brands.models import Brand, Location, Membership

User = get_user_model()


@pytest.fixture(autouse=True)
def _no_axes_lockouts(settings):
    settings.AXES_ENABLED = False


def make_user(username, brand=None, role=Membership.Role.EMPLOYEE, **kw):
    user = User.objects.create_user(username=username, password="Str0ng-pass-123", **kw)
    if brand is not None:
        Membership.objects.create(user=user, brand=brand, role=role)
    return user


def client_for(user):
    c = APIClient()
    c.force_authenticate(user)
    return c


@pytest.fixture
def brand_a(db):
    return Brand.objects.create(name="Бренд А", slug="brand-a")


@pytest.fixture
def brand_b(db):
    return Brand.objects.create(name="Бренд Б", slug="brand-b")


@pytest.fixture
def admin_a(brand_a):
    return make_user("admin_a", brand_a, Membership.Role.ADMIN)


@pytest.fixture
def employee_a(brand_a):
    return make_user("employee_a", brand_a)


@pytest.fixture
def admin_b(brand_b):
    return make_user("admin_b", brand_b, Membership.Role.ADMIN)


@pytest.fixture
def wh_a(brand_a):
    return Location.objects.create(brand=brand_a, kind=Location.Kind.WAREHOUSE, code="WH1", name="Склад А1")


@pytest.fixture
def store_a(brand_a):
    return Location.objects.create(brand=brand_a, kind=Location.Kind.STORE, code="S1", name="Точка А1")


@pytest.fixture
def wh_b(brand_b):
    return Location.objects.create(brand=brand_b, kind=Location.Kind.WAREHOUSE, code="WH1", name="Склад Б1")
