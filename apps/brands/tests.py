import pytest
from rest_framework.test import APIClient

from apps.brands.models import Location, Membership
from conftest import client_for, make_user

pytestmark = pytest.mark.django_db


# --- изоляция брендов ---

def test_anonymous_gets_403(brand_a, wh_a):
    assert APIClient().get("/api/b/brand-a/locations/").status_code == 403


def test_foreign_brand_is_404(admin_b, brand_a, wh_a):
    c = client_for(admin_b)
    assert c.get("/api/b/brand-a/locations/").status_code == 404
    assert c.get(f"/api/b/brand-a/locations/{wh_a.id}/").status_code == 404
    assert c.post("/api/b/brand-a/locations/", {"kind": "store", "code": "X", "name": "X"}).status_code == 404


def test_object_of_other_brand_not_reachable_via_own_brand(admin_a, wh_b):
    c = client_for(admin_a)
    assert c.get(f"/api/b/brand-a/locations/{wh_b.id}/").status_code == 404
    assert c.patch(f"/api/b/brand-a/locations/{wh_b.id}/", {"name": "hack"}).status_code == 404
    wh_b.refresh_from_db()
    assert wh_b.name == "Склад Б1"


def test_list_contains_only_own_brand(admin_a, wh_a, wh_b):
    data = client_for(admin_a).get("/api/b/brand-a/locations/").json()
    assert [x["id"] for x in data] == [wh_a.id]


def test_create_sets_brand_from_url_ignoring_payload(admin_a, brand_a, brand_b):
    r = client_for(admin_a).post(
        "/api/b/brand-a/locations/", {"kind": "store", "code": "S9", "name": "Новая", "brand": brand_b.id}
    )
    assert r.status_code == 201
    assert Location.objects.get(pk=r.json()["id"]).brand == brand_a


def test_same_code_allowed_in_different_brands(admin_a, wh_b):
    r = client_for(admin_a).post("/api/b/brand-a/locations/", {"kind": "warehouse", "code": "WH1", "name": "Склад"})
    assert r.status_code == 201


def test_inactive_membership_loses_access(brand_a, wh_a):
    u = make_user("gone", brand_a)
    Membership.objects.filter(user=u).update(is_active=False)
    assert client_for(u).get("/api/b/brand-a/locations/").status_code == 404


def test_inactive_brand_is_404(admin_a, brand_a):
    brand_a.is_active = False
    brand_a.save()
    assert client_for(admin_a).get("/api/b/brand-a/locations/").status_code == 404


def test_superuser_sees_any_brand(brand_a, wh_a):
    su = make_user("root", is_superuser=True, is_staff=True)
    assert client_for(su).get("/api/b/brand-a/locations/").status_code == 200


# --- роли ---

def test_employee_reads_but_cannot_change_locations(employee_a, wh_a):
    c = client_for(employee_a)
    assert c.get("/api/b/brand-a/locations/").status_code == 200
    assert c.post("/api/b/brand-a/locations/", {"kind": "store", "code": "X", "name": "X"}).status_code == 403
    assert c.patch(f"/api/b/brand-a/locations/{wh_a.id}/", {"name": "x"}).status_code == 403


def test_employee_cannot_manage_members(employee_a):
    assert client_for(employee_a).get("/api/b/brand-a/members/").status_code == 403


def test_admin_creates_employee_who_can_login(admin_a, brand_a):
    r = client_for(admin_a).post(
        "/api/b/brand-a/members/",
        {"username": "seller1", "password": "Kassa-2026-pass", "first_name": "Иван", "role": "employee"},
    )
    assert r.status_code == 201, r.json()
    c = APIClient()
    c.get("/api/auth/csrf/")
    r = c.post("/api/auth/login/", {"username": "seller1", "password": "Kassa-2026-pass"}, format="json")
    assert r.status_code == 200
    assert r.json()["brands"] == [{"slug": "brand-a", "name": "Бренд А", "role": "employee", "timezone": "Europe/Moscow"}]


def test_member_username_must_be_unique_globally(admin_a, admin_b):
    r = client_for(admin_a).post(
        "/api/b/brand-a/members/", {"username": "admin_b", "password": "Kassa-2026-pass", "role": "employee"}
    )
    assert r.status_code == 400


def test_last_admin_cannot_be_demoted(admin_a):
    m = Membership.objects.get(user=admin_a)
    r = client_for(admin_a).patch(f"/api/b/brand-a/members/{m.id}/", {"role": "employee"})
    assert r.status_code == 400


def test_members_of_other_brand_invisible(admin_a, admin_b):
    data = client_for(admin_a).get("/api/b/brand-a/members/").json()
    assert {x["username"] for x in data} == {"admin_a"}
    mb = Membership.objects.get(user=admin_b)
    assert client_for(admin_a).patch(f"/api/b/brand-a/members/{mb.id}/", {"role": "employee"}).status_code == 404


# --- вход ---

def test_login_wrong_password(admin_a):
    r = APIClient().post("/api/auth/login/", {"username": "admin_a", "password": "nope"}, format="json")
    assert r.status_code == 400


def test_demo_login(settings, brand_a, wh_a):
    settings.DEMO_BRAND = "brand-a"
    seller = make_user("demo_seller")
    Membership.objects.create(user=seller, brand=brand_a, role="employee")
    c = APIClient()
    assert c.get("/api/auth/demo/").json() == {"admin": False, "employee": True}
    assert c.post("/api/auth/demo/", {"role": "admin"}, format="json").status_code == 404
    r = c.post("/api/auth/demo/", {"role": "employee"}, format="json")
    assert r.status_code == 200 and r.json()["username"] == "demo_seller"
    assert c.get("/api/b/brand-a/locations/").status_code == 200


def test_demo_login_never_superuser(settings, brand_a):
    settings.DEMO_BRAND = "brand-a"
    u = make_user("demo_admin")
    u.is_superuser = True
    u.save()
    Membership.objects.create(user=u, brand=brand_a, role="admin")
    assert APIClient().post("/api/auth/demo/", {"role": "admin"}, format="json").status_code == 404


def test_me_requires_auth():
    assert APIClient().get("/api/auth/me/").status_code == 403


def test_api_dates_in_brand_timezone(admin_a, brand_a, wh_a):
    """Наивная дата из формы понимается в поясе бренда, ответ — с его смещением."""
    from apps.catalog.models import Category, Product

    brand_a.timezone = "Asia/Vladivostok"
    brand_a.save()
    c = client_for(admin_a)
    r = c.post(f"/api/b/brand-a/receipts/", {"location": wh_a.id, "date": "2026-10-18T09:30", "lines": []})
    assert r.status_code == 201, r.json()
    assert r.json()["date"].startswith("2026-10-18T09:30:00+10:00")
    from apps.inventory.models import Receipt

    assert Receipt.objects.get().date.isoformat() == "2026-10-17T23:30:00+00:00"



def test_one_brand_per_user(admin_a, brand_b):
    from django.core.exceptions import ValidationError
    from django.db import IntegrityError, transaction

    m = Membership(user=admin_a, brand=brand_b, role="employee")
    with pytest.raises(ValidationError):
        m.full_clean()
    with pytest.raises(IntegrityError), transaction.atomic():
        Membership.objects.create(user=admin_a, brand=brand_b)



def test_location_code_auto(admin_a, wh_a):
    c = client_for(admin_a)
    r = c.post("/api/b/brand-a/locations/", {"kind": "warehouse", "code": "", "name": "Второй склад"})
    assert r.status_code == 201 and r.json()["code"] == "WH2"  # WH1 уже занят
    r = c.post("/api/b/brand-a/locations/", {"kind": "store", "name": "Точка"})
    assert r.json()["code"] == "S1"
    r = c.post("/api/b/brand-a/locations/", {"kind": "store", "code": "wh2", "name": "Дубль"})
    assert r.status_code == 400 and "code" in r.json()
