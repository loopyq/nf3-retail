import threading
from decimal import Decimal

import pytest
from django.db import connection

from apps.brands.models import Location
from apps.catalog.models import Category, Product
from apps.inventory import services
from apps.inventory.models import Receipt, ReceiptLine, Stock, StockMove, WriteOff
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
def prod_kg(brand_a, cat_a):
    return Product.objects.create(brand=brand_a, category=cat_a, sku="P2", name="Кофе", price=900, unit="kg")


def qty(product, location):
    s = Stock.objects.filter(product=product, location=location).first()
    return s.quantity if s else Decimal(0)


def receipt(c, loc, lines, post=True):
    r = c.post(f"{A}/receipts/", {"location": loc.id, "lines": lines})
    assert r.status_code == 201, r.json()
    if post:
        p = c.post(f"{A}/receipts/{r.json()['id']}/post/")
        assert p.status_code == 200, p.json()
        return p.json()
    return r.json()


# ---------- оприходование и списание ----------

def test_receipt_post_increases_stock_and_writes_moves(employee_a, wh_a, prod):
    c = client_for(employee_a)
    doc = receipt(c, wh_a, [{"product": prod.id, "quantity": "10"}])
    assert doc["status"] == "posted" and doc["number"] == "ОП-000001"
    assert qty(prod, wh_a) == 10
    assert StockMove.objects.filter(doc_type="receipt", doc_id=doc["id"], quantity=10).count() == 1


def test_numbering_is_per_brand_and_type(employee_a, admin_b, wh_a, wh_b, prod):
    c = client_for(employee_a)
    assert receipt(c, wh_a, [], post=False)["number"] == "ОП-000001"
    assert receipt(c, wh_a, [], post=False)["number"] == "ОП-000002"
    r = c.post(f"{A}/writeoffs/", {"location": wh_a.id, "lines": []})
    assert r.json()["number"] == "СП-000001"
    rb = client_for(admin_b).post("/api/b/brand-b/receipts/", {"location": wh_b.id, "lines": []})
    assert rb.json()["number"] == "ОП-000001"


def test_writeoff_cannot_go_negative(employee_a, wh_a, prod):
    c = client_for(employee_a)
    receipt(c, wh_a, [{"product": prod.id, "quantity": "3"}])
    w = c.post(f"{A}/writeoffs/", {"location": wh_a.id, "reason": "damage", "lines": [{"product": prod.id, "quantity": "5"}]})
    r = c.post(f"{A}/writeoffs/{w.json()['id']}/post/")
    assert r.status_code == 400
    body = r.json()
    assert body["code"] == "shortage"
    assert body["shortages"][0]["sku"] == "P1" and body["shortages"][0]["available"] == "3"
    assert qty(prod, wh_a) == 3
    assert WriteOff.objects.get(pk=w.json()["id"]).status == "draft"


def test_unpost_returns_stock_and_only_admin_can(employee_a, admin_a, wh_a, prod):
    doc = receipt(client_for(employee_a), wh_a, [{"product": prod.id, "quantity": "10"}])
    assert client_for(employee_a).post(f"{A}/receipts/{doc['id']}/unpost/").status_code == 403
    r = client_for(admin_a).post(f"{A}/receipts/{doc['id']}/unpost/")
    assert r.status_code == 200 and r.json()["status"] == "draft"
    assert qty(prod, wh_a) == 0
    assert not StockMove.objects.filter(doc_id=doc["id"]).exists()


def test_unpost_blocked_if_stock_already_used(employee_a, admin_a, wh_a, prod):
    c = client_for(employee_a)
    doc = receipt(c, wh_a, [{"product": prod.id, "quantity": "10"}])
    w = c.post(f"{A}/writeoffs/", {"location": wh_a.id, "lines": [{"product": prod.id, "quantity": "8"}]}).json()
    c.post(f"{A}/writeoffs/{w['id']}/post/")
    r = client_for(admin_a).post(f"{A}/receipts/{doc['id']}/unpost/")
    assert r.status_code == 400 and r.json()["code"] == "shortage"
    assert qty(prod, wh_a) == 2


def test_posted_doc_is_read_only(employee_a, admin_a, wh_a, prod):
    c = client_for(employee_a)
    doc = receipt(c, wh_a, [{"product": prod.id, "quantity": "1"}])
    assert c.patch(f"{A}/receipts/{doc['id']}/", {"comment": "x"}).status_code == 400
    assert client_for(admin_a).delete(f"{A}/receipts/{doc['id']}/").status_code == 400
    assert c.post(f"{A}/receipts/{doc['id']}/post/").status_code == 400  # повторно не проводится
    assert qty(prod, wh_a) == 1


def test_draft_delete_by_author_or_admin(employee_a, admin_a, brand_a, wh_a):
    from conftest import make_user

    other = make_user("other_emp", brand_a)
    d = receipt(client_for(employee_a), wh_a, [], post=False)
    assert client_for(other).delete(f"{A}/receipts/{d['id']}/").status_code == 403
    assert client_for(employee_a).delete(f"{A}/receipts/{d['id']}/").status_code == 204
    d2 = receipt(client_for(employee_a), wh_a, [], post=False)
    assert client_for(admin_a).delete(f"{A}/receipts/{d2['id']}/").status_code == 204


def test_empty_doc_and_inactive_product_not_posted(employee_a, wh_a, prod):
    c = client_for(employee_a)
    d = receipt(c, wh_a, [], post=False)
    assert c.post(f"{A}/receipts/{d['id']}/post/").json()["code"] == "empty"
    d = receipt(c, wh_a, [{"product": prod.id, "quantity": "1"}], post=False)
    prod.is_active = False
    prod.save()
    assert c.post(f"{A}/receipts/{d['id']}/post/").json()["code"] == "inactive_product"


def test_whole_units_and_fractional_kg(employee_a, wh_a, prod, prod_kg):
    c = client_for(employee_a)
    r = c.post(f"{A}/receipts/", {"location": wh_a.id, "lines": [{"product": prod.id, "quantity": "1.5"}]})
    assert r.status_code == 400
    doc = receipt(c, wh_a, [{"product": prod_kg.id, "quantity": "2.250"}])
    assert doc["lines"][0]["stock"] == "2.250"


def test_duplicate_lines_rejected(employee_a, wh_a, prod):
    r = client_for(employee_a).post(
        f"{A}/receipts/", {"location": wh_a.id, "lines": [{"product": prod.id, "quantity": "1"}, {"product": prod.id, "quantity": "2"}]}
    )
    assert r.status_code == 400


# ---------- изоляция ----------

def test_foreign_product_or_location_rejected(employee_a, brand_b, wh_a, wh_b):
    cat_b = Category.objects.create(brand=brand_b, name="Б")
    pb = Product.objects.create(brand=brand_b, category=cat_b, sku="B1", name="Чужой")
    c = client_for(employee_a)
    assert c.post(f"{A}/receipts/", {"location": wh_a.id, "lines": [{"product": pb.id, "quantity": "1"}]}).status_code == 400
    assert c.post(f"{A}/receipts/", {"location": wh_b.id, "lines": []}).status_code == 400


def test_foreign_documents_invisible(admin_b, employee_a, wh_a, prod):
    doc = receipt(client_for(employee_a), wh_a, [{"product": prod.id, "quantity": "1"}])
    c = client_for(admin_b)
    assert c.get(f"/api/b/brand-b/receipts/{doc['id']}/").status_code == 404
    assert c.post(f"/api/b/brand-b/receipts/{doc['id']}/unpost/").status_code == 404
    assert c.get("/api/b/brand-b/stock/").json()["count"] == 0
    assert c.get(f"/api/b/brand-b/products/{prod.id}/stock/").status_code == 404


# ---------- остатки ----------

def test_stock_matrix_and_low(employee_a, brand_a, wh_a, store_a, prod, prod_kg):
    c = client_for(employee_a)
    receipt(c, wh_a, [{"product": prod.id, "quantity": "10"}, {"product": prod_kg.id, "quantity": "1"}])
    receipt(c, store_a, [{"product": prod.id, "quantity": "2"}])
    r = c.patch(f"{A}/products/{prod.id}/stock/", [{"location": store_a.id, "min_quantity": "5"}], format="json")
    assert r.status_code == 200
    row = next(x for x in r.json() if x["location"] == store_a.id)
    assert row["low"] is True
    data = c.get(f"{A}/stock/").json()
    by = {x["sku"]: x for x in data["results"]}
    assert by["P1"]["total"] == "12.000"
    assert by["P1"]["stocks"][str(store_a.id)]["low"] is True
    assert [x["sku"] for x in c.get(f"{A}/stock/?only_low=true").json()["results"]] == ["P1"]
    assert [x["sku"] for x in c.get(f"{A}/stock/?only_low=true&location={wh_a.id}").json()["results"]] == []
    assert {l["code"] for l in data["locations"]} == {"WH1", "S1"}


def test_moves_history(employee_a, wh_a, prod):
    c = client_for(employee_a)
    receipt(c, wh_a, [{"product": prod.id, "quantity": "4"}])
    moves = c.get(f"{A}/stock/moves/?product={prod.id}").json()["results"]
    assert moves[0]["doc_number"] == "ОП-000001" and moves[0]["quantity"] == "4.000" and moves[0]["doc_path"] == "docs/receipts"


def test_products_list_has_stock_total(employee_a, wh_a, prod):
    receipt(client_for(employee_a), wh_a, [{"product": prod.id, "quantity": "7"}])
    rows = client_for(employee_a).get(f"{A}/products/?ordering=-stock_total").json()["results"]
    assert rows[0]["sku"] == "P1" and rows[0]["stock_total"] == "7.000"


def test_location_with_moves_cannot_be_deleted(employee_a, admin_a, wh_a, prod):
    receipt(client_for(employee_a), wh_a, [{"product": prod.id, "quantity": "1"}])
    assert client_for(admin_a).delete(f"{A}/locations/{wh_a.id}/").status_code == 400


# ---------- конкурентность ----------

@pytest.mark.django_db(transaction=True)
def test_parallel_writeoffs_of_last_unit(brand_a, wh_a, prod, employee_a):
    """Два одновременных списания последней единицы: проходит ровно одно."""
    r = Receipt.objects.create(brand=brand_a, number="T-1", location=wh_a)
    ReceiptLine.objects.create(document=r, product=prod, quantity=1)
    services.post(r, employee_a)
    docs = []
    for n in range(2):
        w = WriteOff.objects.create(brand=brand_a, number=f"T-W{n}", location=wh_a)
        w.lines.create(product=prod, quantity=1)
        docs.append(w)

    results, barrier = [], threading.Barrier(2)

    def worker(doc):
        try:
            barrier.wait()
            services.post(doc, employee_a)
            results.append("ok")
        except services.StockShortage:
            results.append("shortage")
        finally:
            connection.close()

    threads = [threading.Thread(target=worker, args=(d,)) for d in docs]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert sorted(results) == ["ok", "shortage"]
    assert qty(prod, wh_a) == 0


def test_manual_payload_dates_in_brand_timezone(employee_a, brand_a, wh_a, prod):
    brand_a.timezone = "Asia/Vladivostok"
    brand_a.save()
    c = client_for(employee_a)
    receipt(c, wh_a, [{"product": prod.id, "quantity": "1"}])
    assert c.get(f"{A}/receipts/").json()["results"][0]["date"].endswith("+10:00")
    assert c.get(f"{A}/stock/moves/?product={prod.id}").json()["results"][0]["moved_at"].endswith("+10:00")
    assert c.get(f"{A}/products/{prod.id}/history/").json()[0]["date"].endswith("+10:00")
