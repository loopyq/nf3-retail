from decimal import Decimal

import pytest

from apps.brands.models import Location
from apps.catalog.models import Category, Product
from apps.inventory.models import Stock, StockMove
from conftest import client_for

pytestmark = pytest.mark.django_db
A = "/api/b/brand-a"


@pytest.fixture
def cat_a(brand_a):
    return Category.objects.create(brand=brand_a, name="Общее")


@pytest.fixture
def prod(brand_a, cat_a):
    return Product.objects.create(brand=brand_a, category=cat_a, sku="P1", name="Кружка", price=100)


@pytest.fixture
def prod2(brand_a, cat_a):
    return Product.objects.create(brand=brand_a, category=cat_a, sku="P2", name="Тарелка", price=200)


def qty(product, location):
    s = Stock.objects.filter(product=product, location=location).first()
    return s.quantity if s else Decimal(0)


def stock_in(c, loc, lines):
    r = c.post(f"{A}/receipts/", {"location": loc.id, "lines": lines}).json()
    assert c.post(f"{A}/receipts/{r['id']}/post/").status_code == 200


def new_transfer(c, src, dst, lines):
    r = c.post(f"{A}/transfers/", {"source": src.id, "destination": dst.id, "lines": lines})
    assert r.status_code == 201, r.json()
    return r.json()


def test_full_cycle_with_discrepancy(employee_a, wh_a, store_a, prod, prod2):
    c = client_for(employee_a)
    stock_in(c, wh_a, [{"product": prod.id, "quantity": "10"}, {"product": prod2.id, "quantity": "4"}])
    t = new_transfer(c, wh_a, store_a, [{"product": prod.id, "quantity": "5"}, {"product": prod2.id, "quantity": "2"}])
    assert t["number"] == "ПМ-000001" and t["status"] == "draft"

    r = c.post(f"{A}/transfers/{t['id']}/ship/")
    assert r.status_code == 200 and r.json()["status"] == "shipped"
    assert qty(prod, wh_a) == 5 and qty(prod, store_a) == 0
    # «в пути» видно в матрице и в карточке товара
    m = c.get(f"{A}/stock/?ids={prod.id}").json()["results"][0]
    assert m["stocks"][str(store_a.id)]["in_transit"] == "5.000"
    ps = {x["location"]: x for x in c.get(f"{A}/products/{prod.id}/stock/").json()}
    assert ps[store_a.id]["in_transit"] == "5.000"

    r = c.post(f"{A}/transfers/{t['id']}/receive/", {"lines": [{"product": prod.id, "quantity_received": "4"}]}, format="json")
    assert r.status_code == 200, r.json()
    body = r.json()
    assert body["status"] == "received"
    lines = {l["sku"]: l for l in body["lines"]}
    assert lines["P1"]["quantity_received"] == "4.000" and lines["P1"]["discrepancy"] == "1.000"
    assert lines["P2"]["quantity_received"] == "2.000" and lines["P2"]["discrepancy"] == "0.000"
    assert qty(prod, store_a) == 4 and qty(prod2, store_a) == 2
    assert StockMove.objects.filter(doc_type="transfer_out", doc_id=t["id"]).count() == 2
    assert StockMove.objects.filter(doc_type="transfer_in", doc_id=t["id"]).count() == 2


def test_ship_blocked_on_shortage(employee_a, wh_a, store_a, prod):
    c = client_for(employee_a)
    stock_in(c, wh_a, [{"product": prod.id, "quantity": "2"}])
    t = new_transfer(c, wh_a, store_a, [{"product": prod.id, "quantity": "3"}])
    r = c.post(f"{A}/transfers/{t['id']}/ship/")
    assert r.status_code == 400 and r.json()["code"] == "shortage"
    assert qty(prod, wh_a) == 2


def test_cannot_receive_more_than_sent(employee_a, wh_a, store_a, prod):
    c = client_for(employee_a)
    stock_in(c, wh_a, [{"product": prod.id, "quantity": "5"}])
    t = new_transfer(c, wh_a, store_a, [{"product": prod.id, "quantity": "5"}])
    c.post(f"{A}/transfers/{t['id']}/ship/")
    r = c.post(f"{A}/transfers/{t['id']}/receive/", {"lines": [{"product": prod.id, "quantity_received": "6"}]}, format="json")
    assert r.status_code == 400 and r.json()["code"] == "bad_received"


def test_cancel_shipment_returns_to_source(employee_a, wh_a, store_a, prod):
    c = client_for(employee_a)
    stock_in(c, wh_a, [{"product": prod.id, "quantity": "5"}])
    t = new_transfer(c, wh_a, store_a, [{"product": prod.id, "quantity": "5"}])
    c.post(f"{A}/transfers/{t['id']}/ship/")
    r = c.post(f"{A}/transfers/{t['id']}/cancel-shipment/")
    assert r.status_code == 200 and r.json()["status"] == "draft"
    assert qty(prod, wh_a) == 5
    assert not StockMove.objects.filter(doc_id=t["id"], doc_type__startswith="transfer").exists()


def test_cancel_receipt_admin_only_and_checks_stock(employee_a, admin_a, wh_a, store_a, prod):
    c = client_for(employee_a)
    stock_in(c, wh_a, [{"product": prod.id, "quantity": "5"}])
    t = new_transfer(c, wh_a, store_a, [{"product": prod.id, "quantity": "5"}])
    c.post(f"{A}/transfers/{t['id']}/ship/")
    c.post(f"{A}/transfers/{t['id']}/receive/", {"lines": []}, format="json")
    assert c.post(f"{A}/transfers/{t['id']}/cancel-receipt/").status_code == 403
    # товар на точке уже частично списали — отменить приёмку нельзя
    w = c.post(f"{A}/writeoffs/", {"location": store_a.id, "lines": [{"product": prod.id, "quantity": "3"}]}).json()
    c.post(f"{A}/writeoffs/{w['id']}/post/")
    r = client_for(admin_a).post(f"{A}/transfers/{t['id']}/cancel-receipt/")
    assert r.status_code == 400 and r.json()["code"] == "shortage"
    # вернули списание — теперь можно
    client_for(admin_a).post(f"{A}/writeoffs/{w['id']}/unpost/")
    r = client_for(admin_a).post(f"{A}/transfers/{t['id']}/cancel-receipt/")
    assert r.status_code == 200 and r.json()["status"] == "shipped"
    assert qty(prod, store_a) == 0 and qty(prod, wh_a) == 0


def test_shipped_transfer_is_read_only_and_not_deletable(employee_a, admin_a, wh_a, store_a, prod):
    c = client_for(employee_a)
    stock_in(c, wh_a, [{"product": prod.id, "quantity": "1"}])
    t = new_transfer(c, wh_a, store_a, [{"product": prod.id, "quantity": "1"}])
    c.post(f"{A}/transfers/{t['id']}/ship/")
    assert c.patch(f"{A}/transfers/{t['id']}/", {"comment": "x"}).status_code == 400
    assert client_for(admin_a).delete(f"{A}/transfers/{t['id']}/").status_code == 400
    assert c.post(f"{A}/transfers/{t['id']}/post/").status_code == 404


def test_same_location_rejected(employee_a, wh_a):
    r = client_for(employee_a).post(f"{A}/transfers/", {"source": wh_a.id, "destination": wh_a.id, "lines": []})
    assert r.status_code == 400 and "destination" in r.json()


def test_cross_brand_transfer_impossible(employee_a, wh_a, wh_b):
    r = client_for(employee_a).post(f"{A}/transfers/", {"source": wh_a.id, "destination": wh_b.id, "lines": []})
    assert r.status_code == 400


def test_list_filters_by_either_side(employee_a, brand_a, wh_a, store_a, prod):
    other = Location.objects.create(brand=brand_a, kind="store", code="S2", name="Точка 2")
    c = client_for(employee_a)
    new_transfer(c, wh_a, store_a, [])
    new_transfer(c, other, wh_a, [])
    assert c.get(f"{A}/transfers/?location={wh_a.id}").json()["count"] == 2
    assert c.get(f"{A}/transfers/?location={store_a.id}").json()["count"] == 1
    assert c.get(f"{A}/transfers/?destination={wh_a.id}").json()["count"] == 1


def test_from_shortage_counts_in_transit(employee_a, wh_a, store_a, prod, prod2):
    c = client_for(employee_a)
    stock_in(c, wh_a, [{"product": prod.id, "quantity": "100"}, {"product": prod2.id, "quantity": "1"}])
    stock_in(c, store_a, [{"product": prod.id, "quantity": "2"}])
    c.patch(f"{A}/products/{prod.id}/stock/", [{"location": store_a.id, "min_quantity": "10"}], format="json")
    c.patch(f"{A}/products/{prod2.id}/stock/", [{"location": store_a.id, "min_quantity": "5"}], format="json")

    r = c.post(f"{A}/transfers/from-shortage/", {"source": wh_a.id, "destination": store_a.id}, format="json")
    assert r.status_code == 201, r.json()
    lines = {l["sku"]: l["quantity"] for l in r.json()["lines"]}
    assert lines == {"P1": "8.000", "P2": "1.000"}  # P2: нужно 5, но на складе только 1

    c.post(f"{A}/transfers/{r.json()['id']}/ship/")
    # всё нужное уже в пути — второй раз формировать нечего
    r2 = c.post(f"{A}/transfers/from-shortage/", {"source": wh_a.id, "destination": store_a.id}, format="json")
    assert r2.status_code == 400 and r2.json()["code"] == "nothing_to_transfer"


def test_moves_link_to_transfer(employee_a, wh_a, store_a, prod):
    c = client_for(employee_a)
    stock_in(c, wh_a, [{"product": prod.id, "quantity": "1"}])
    t = new_transfer(c, wh_a, store_a, [{"product": prod.id, "quantity": "1"}])
    c.post(f"{A}/transfers/{t['id']}/ship/")
    m = c.get(f"{A}/stock/moves/?product={prod.id}").json()["results"][0]
    assert m["doc_path"] == "docs/transfers" and m["doc_title"] == "Перемещение, отправка" and m["doc_id"] == t["id"]



# ---------- пополнение точки с подбором источника ----------

def test_replenish_prefers_warehouse_then_other_store_keeping_one(employee_a, brand_a, wh_a, store_a, prod, prod2):
    c = client_for(employee_a)
    store2 = Location.objects.create(brand=brand_a, kind="store", code="S2", name="Точка 2")
    store3 = Location.objects.create(brand=brand_a, kind="store", code="S3", name="Точка 3")
    stock_in(c, wh_a, [{"product": prod.id, "quantity": "3"}])           # на складе мало
    stock_in(c, store2, [{"product": prod.id, "quantity": "4"}, {"product": prod2.id, "quantity": "1"}])
    stock_in(c, store3, [{"product": prod.id, "quantity": "10"}])
    c.patch(f"{A}/products/{prod.id}/stock/", [{"location": store_a.id, "min_quantity": "10"}, {"location": store3.id, "min_quantity": "6"}], format="json")
    c.patch(f"{A}/products/{prod2.id}/stock/", [{"location": store_a.id, "min_quantity": "2"}], format="json")

    plan = c.get(f"{A}/transfers/replenish/?destination={store_a.id}").json()
    got = [(x["sku"], x["source_name"], x["quantity"]) for x in plan["lines"]]
    # P1: нужно 10 → склад 3 (до нуля), затем точка с большим запасом: Точка 2 — 3 (оставить 1), Точка 3 — 4 (оставить свой минимум 6)
    assert got == [("P1", "Склад А1", "3.000"), ("P1", "Точка 3", "4.000"), ("P1", "Точка 2", "3.000")]
    # P2: на Точке 2 единственная штука — забирать нельзя
    assert [(x["sku"], x["missing"]) for x in plan["uncovered"]] == [("P2", "2.000")]

    r = c.post(f"{A}/transfers/replenish/", {"destination": store_a.id}, format="json")
    assert r.status_code == 201, r.json()
    assert sorted((t["source_name"], t["lines"]) for t in r.json()["transfers"]) == [("Склад А1", 1), ("Точка 2", 1), ("Точка 3", 1)]
    # уже в пути после отправки — план пересчитывается
    for t in r.json()["transfers"]:
        c.post(f"{A}/transfers/{t['id']}/ship/")
    assert c.get(f"{A}/transfers/replenish/?destination={store_a.id}").json()["lines"] == []


def test_replenish_with_fixed_source(employee_a, brand_a, wh_a, store_a, prod):
    c = client_for(employee_a)
    store2 = Location.objects.create(brand=brand_a, kind="store", code="S2", name="Точка 2")
    stock_in(c, wh_a, [{"product": prod.id, "quantity": "50"}])
    stock_in(c, store2, [{"product": prod.id, "quantity": "50"}])
    c.patch(f"{A}/products/{prod.id}/stock/", [{"location": store_a.id, "min_quantity": "5"}], format="json")
    plan = c.get(f"{A}/transfers/replenish/?destination={store_a.id}&source={store2.id}").json()
    assert [(x["source_name"], x["quantity"]) for x in plan["lines"]] == [("Точка 2", "5.000")]


def test_summary_low_stock_only_stores(employee_a, wh_a, store_a, prod):
    c = client_for(employee_a)
    c.patch(f"{A}/products/{prod.id}/stock/", [{"location": wh_a.id, "min_quantity": "5"}, {"location": store_a.id, "min_quantity": "2"}], format="json")
    low = c.get(f"{A}/reports/summary/").json()["low_stock"]
    assert low["count"] == 1 and low["items"][0]["location"] == "Точка А1"
    assert low["by_store"] == [{"location": store_a.id, "location_name": "Точка А1", "count": 1}]
