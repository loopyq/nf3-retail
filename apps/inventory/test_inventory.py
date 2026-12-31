from decimal import Decimal

import pytest

from apps.catalog.models import Category, Product
from apps.inventory.models import InventoryLine, Stock, StockMove
from conftest import client_for

pytestmark = pytest.mark.django_db
A = "/api/b/brand-a"


@pytest.fixture
def cat_a(brand_a):
    return Category.objects.create(brand=brand_a, name="Общее")


@pytest.fixture
def p1(brand_a, cat_a):
    return Product.objects.create(brand=brand_a, category=cat_a, sku="P1", name="Кружка", price=100)


@pytest.fixture
def p2(brand_a, cat_a):
    return Product.objects.create(brand=brand_a, category=cat_a, sku="P2", name="Тарелка", price=200)


@pytest.fixture
def p3(brand_a, cat_a):
    return Product.objects.create(brand=brand_a, category=cat_a, sku="P3", name="Кофе", price=900, unit="kg")


def qty(product, location):
    s = Stock.objects.filter(product=product, location=location).first()
    return s.quantity if s else Decimal(0)


def stock_in(c, loc, lines):
    r = c.post(f"{A}/receipts/", {"location": loc.id, "lines": lines}).json()
    assert c.post(f"{A}/receipts/{r['id']}/post/").status_code == 200


def new_inv(c, loc, mode="partial"):
    r = c.post(f"{A}/inventories/", {"location": loc.id, "mode": mode})
    assert r.status_code == 201, r.json()
    return r.json()


def count(c, inv, product, q, op="set"):
    r = c.post(f"{A}/inventories/{inv['id']}/count/", {"product": product.id, "quantity": q, "op": op}, format="json")
    assert r.status_code == 200, r.json()
    return r.json()


def test_partial_inventory(employee_a, wh_a, p1, p2):
    c = client_for(employee_a)
    stock_in(c, wh_a, [{"product": p1.id, "quantity": "10"}, {"product": p2.id, "quantity": "5"}])
    inv = new_inv(c, wh_a)
    assert inv["number"] == "ИН-000001"
    count(c, inv, p1, "8")
    r = c.post(f"{A}/inventories/{inv['id']}/post/")
    assert r.status_code == 200, r.json()
    body = r.json()
    assert body["status"] == "posted"
    assert body["summary"]["shortage"] == "2.000" and body["summary"]["shortage_sum"] == "200.00"
    assert qty(p1, wh_a) == 8 and qty(p2, wh_a) == 5  # p2 не считали — не тронут
    assert StockMove.objects.get(doc_type="inventory", doc_id=inv["id"]).quantity == -2


def test_full_inventory_zeroes_uncounted(employee_a, wh_a, p1, p2, p3):
    c = client_for(employee_a)
    stock_in(c, wh_a, [{"product": p1.id, "quantity": "10"}, {"product": p2.id, "quantity": "5"}])
    inv = new_inv(c, wh_a, "full")
    count(c, inv, p1, "12")  # излишек
    count(c, inv, p3, "1.5")  # нашли товар, которого не было на учёте
    body = c.post(f"{A}/inventories/{inv['id']}/post/").json()
    assert qty(p1, wh_a) == 12 and qty(p2, wh_a) == 0 and qty(p3, wh_a) == Decimal("1.5")
    lines = {l["sku"]: l for l in body["lines"]}
    assert lines["P2"]["auto_added"] is True and lines["P2"]["difference"] == "-5.000"
    assert lines["P1"]["difference"] == "2.000" and lines["P3"]["difference"] == "1.500"
    assert body["summary"]["surplus"] == "3.500" and body["summary"]["shortage"] == "5.000"


def test_scan_adds_and_set_overrides(employee_a, wh_a, p1):
    c = client_for(employee_a)
    inv = new_inv(c, wh_a)
    count(c, inv, p1, 1, op="add")
    line = count(c, inv, p1, 1, op="add")
    assert line["quantity_counted"] == "2.000"
    line = count(c, inv, p1, "7")
    assert line["quantity_counted"] == "7.000"
    line = count(c, inv, p1, None)  # снять отметку «посчитано»
    assert line["quantity_counted"] is None


def test_whole_units_validated(employee_a, wh_a, p1):
    c = client_for(employee_a)
    inv = new_inv(c, wh_a)
    r = c.post(f"{A}/inventories/{inv['id']}/count/", {"product": p1.id, "quantity": "1.5", "op": "set"}, format="json")
    assert r.status_code == 400


def test_fill_adds_stock_lines_with_book(employee_a, wh_a, p1, p2, p3):
    c = client_for(employee_a)
    stock_in(c, wh_a, [{"product": p1.id, "quantity": "10"}, {"product": p2.id, "quantity": "5"}])
    inv = new_inv(c, wh_a)
    count(c, inv, p1, "10")
    r = c.post(f"{A}/inventories/{inv['id']}/fill/", {}, format="json").json()
    assert r["added"] == 1
    books = {l["sku"]: (l["quantity_book"], l["quantity_counted"]) for l in r["lines"]}
    assert books == {"P1": ("10.000", "10.000"), "P2": ("5.000", None)}


def test_book_changed_requires_confirmation(employee_a, wh_a, p1):
    c = client_for(employee_a)
    stock_in(c, wh_a, [{"product": p1.id, "quantity": "10"}])
    inv = new_inv(c, wh_a)
    count(c, inv, p1, "10")
    # пока считали — списали 3
    w = c.post(f"{A}/writeoffs/", {"location": wh_a.id, "lines": [{"product": p1.id, "quantity": "3"}]}).json()
    c.post(f"{A}/writeoffs/{w['id']}/post/")
    r = c.post(f"{A}/inventories/{inv['id']}/post/")
    assert r.status_code == 400 and r.json()["code"] == "book_changed"
    assert r.json()["changes"][0]["was"] == "10" and r.json()["changes"][0]["now"] == "7"
    r = c.post(f"{A}/inventories/{inv['id']}/post/", {"confirm_changed": True}, format="json")
    assert r.status_code == 200
    # факт 10 при учёте 7 на момент проведения → +3
    assert qty(p1, wh_a) == 10
    assert r.json()["lines"][0]["difference"] == "3.000"


def test_unpost_restores_and_removes_auto_lines(employee_a, admin_a, wh_a, p1, p2):
    c = client_for(employee_a)
    stock_in(c, wh_a, [{"product": p1.id, "quantity": "10"}, {"product": p2.id, "quantity": "5"}])
    inv = new_inv(c, wh_a, "full")
    count(c, inv, p1, "9")
    c.post(f"{A}/inventories/{inv['id']}/post/")
    assert c.post(f"{A}/inventories/{inv['id']}/unpost/").status_code == 403
    r = client_for(admin_a).post(f"{A}/inventories/{inv['id']}/unpost/")
    assert r.status_code == 200 and r.json()["status"] == "draft"
    assert qty(p1, wh_a) == 10 and qty(p2, wh_a) == 5
    assert not InventoryLine.objects.filter(document_id=inv["id"], auto_added=True).exists()
    assert r.json()["lines"][0]["difference"] is None


def test_posted_inventory_locked(employee_a, wh_a, p1):
    c = client_for(employee_a)
    stock_in(c, wh_a, [{"product": p1.id, "quantity": "1"}])
    inv = new_inv(c, wh_a)
    count(c, inv, p1, "1")
    c.post(f"{A}/inventories/{inv['id']}/post/")
    r = c.post(f"{A}/inventories/{inv['id']}/count/", {"product": p1.id, "quantity": 1, "op": "add"}, format="json")
    assert r.status_code == 400
    assert c.post(f"{A}/inventories/{inv['id']}/fill/", {}, format="json").status_code == 400


def test_empty_partial_not_posted(employee_a, wh_a):
    c = client_for(employee_a)
    inv = new_inv(c, wh_a)
    assert c.post(f"{A}/inventories/{inv['id']}/post/").json()["code"] == "empty"


def test_location_locked_after_counting(employee_a, wh_a, store_a, p1):
    c = client_for(employee_a)
    inv = new_inv(c, wh_a)
    count(c, inv, p1, "1")
    r = c.patch(f"{A}/inventories/{inv['id']}/", {"location": store_a.id})
    assert r.status_code == 400


def test_foreign_product_and_inventory(employee_a, admin_b, brand_b, wh_a):
    cat_b = Category.objects.create(brand=brand_b, name="Б")
    pb = Product.objects.create(brand=brand_b, category=cat_b, sku="B1", name="Чужой")
    c = client_for(employee_a)
    inv = new_inv(c, wh_a)
    r = c.post(f"{A}/inventories/{inv['id']}/count/", {"product": pb.id, "quantity": 1}, format="json")
    assert r.status_code == 400
    assert client_for(admin_b).get(f"/api/b/brand-b/inventories/{inv['id']}/").status_code == 404


def test_list_counts(employee_a, wh_a, p1, p2):
    c = client_for(employee_a)
    stock_in(c, wh_a, [{"product": p1.id, "quantity": "10"}, {"product": p2.id, "quantity": "5"}])
    inv = new_inv(c, wh_a)
    c.post(f"{A}/inventories/{inv['id']}/fill/", {}, format="json")
    count(c, inv, p1, "7")
    row = c.get(f"{A}/inventories/").json()["results"][0]
    assert (row["lines_count"], row["counted_count"], row["mode"]) == (2, 1, "partial")
