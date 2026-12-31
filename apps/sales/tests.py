from decimal import Decimal

import pytest

from apps.catalog.models import Category, Product
from apps.inventory.models import Stock
from apps.sales.models import Sale
from conftest import client_for

pytestmark = pytest.mark.django_db
A = "/api/b/brand-a"


@pytest.fixture
def cat_a(brand_a):
    return Category.objects.create(brand=brand_a, name="Общее")


@pytest.fixture
def mug(brand_a, cat_a):
    return Product.objects.create(brand=brand_a, category=cat_a, sku="M1", barcode="4600000000011", name="Кружка", price="350.00")


@pytest.fixture
def coffee(brand_a, cat_a):
    return Product.objects.create(brand=brand_a, category=cat_a, sku="C1", name="Кофе", price="1200.00", unit="kg")


def qty(product, location):
    s = Stock.objects.filter(product=product, location=location).first()
    return s.quantity if s else Decimal(0)


def stock_in(c, loc, lines):
    r = c.post(f"{A}/receipts/", {"location": loc.id, "lines": lines}).json()
    assert c.post(f"{A}/receipts/{r['id']}/post/").status_code == 200


def sell(c, loc, lines, payment="cash", **kw):
    return c.post(f"{A}/sales/", {"location": loc.id, "payment_method": payment, "lines": lines, **kw})


def test_checkout_posts_and_totals(employee_a, store_a, mug, coffee):
    c = client_for(employee_a)
    stock_in(c, store_a, [{"product": mug.id, "quantity": "10"}, {"product": coffee.id, "quantity": "5"}])
    r = sell(c, store_a, [{"product": mug.id, "quantity": "3", "discount": "50"}, {"product": coffee.id, "quantity": "0.5"}], "card",
             discount_reason="Постоянный клиент")
    assert r.status_code == 201, r.json()
    s = r.json()
    assert s["number"] == "ПР-000001" and s["status"] == "posted"
    assert (s["subtotal"], s["discount_total"], s["total"]) == ("1650.00", "50.00", "1600.00")
    assert qty(mug, store_a) == 7 and qty(coffee, store_a) == Decimal("4.5")


def test_shortage_saves_nothing(employee_a, store_a, mug):
    c = client_for(employee_a)
    stock_in(c, store_a, [{"product": mug.id, "quantity": "1"}])
    r = sell(c, store_a, [{"product": mug.id, "quantity": "2"}])
    assert r.status_code == 400 and r.json()["code"] == "shortage"
    assert Sale.objects.count() == 0
    # номер не «сгорел»
    stock_in(c, store_a, [{"product": mug.id, "quantity": "5"}])
    assert sell(c, store_a, [{"product": mug.id, "quantity": "2"}]).json()["number"] == "ПР-000001"


def test_only_store_can_sell(employee_a, wh_a, mug):
    c = client_for(employee_a)
    stock_in(c, wh_a, [{"product": mug.id, "quantity": "1"}])
    assert sell(c, wh_a, [{"product": mug.id, "quantity": "1"}]).status_code == 400


def test_price_from_catalog_for_employee_override_for_admin(employee_a, admin_a, store_a, mug):
    stock_in(client_for(admin_a), store_a, [{"product": mug.id, "quantity": "5"}])
    s = sell(client_for(employee_a), store_a, [{"product": mug.id, "quantity": "1", "price": "1.00"}]).json()
    assert s["lines"][0]["price"] == "350.00"
    s = sell(client_for(admin_a), store_a, [{"product": mug.id, "quantity": "1", "price": "300.00"}]).json()
    assert s["lines"][0]["price"] == "300.00" and s["total"] == "300.00"


def test_discount_cannot_exceed_line(employee_a, store_a, mug):
    c = client_for(employee_a)
    stock_in(c, store_a, [{"product": mug.id, "quantity": "5"}])
    r = sell(c, store_a, [{"product": mug.id, "quantity": "1", "discount": "400"}])
    assert r.status_code == 400 and r.json()["code"] == "bad_discount"
    assert Sale.objects.count() == 0


def test_whole_units_and_inactive(employee_a, store_a, mug):
    c = client_for(employee_a)
    stock_in(c, store_a, [{"product": mug.id, "quantity": "5"}])
    assert sell(c, store_a, [{"product": mug.id, "quantity": "1.5"}]).status_code == 400
    mug.is_active = False
    mug.save()
    assert sell(c, store_a, [{"product": mug.id, "quantity": "1"}]).status_code == 400


def test_return_partial_proportional_amount(employee_a, store_a, mug):
    c = client_for(employee_a)
    stock_in(c, store_a, [{"product": mug.id, "quantity": "10"}])
    s = sell(c, store_a, [{"product": mug.id, "quantity": "4", "discount": "100"}], discount_reason="Акция").json()  # 1400 − 100 = 1300
    r = c.post(f"{A}/returns/", {"sale": s["id"], "reason": "defect", "payment_method": "cash", "lines": [{"product": mug.id, "quantity": "1"}]})
    assert r.status_code == 201, r.json()
    assert r.json()["number"] == "ВЗ-000001" and r.json()["total"] == "325.00"
    assert qty(mug, store_a) == 7
    detail = c.get(f"{A}/sales/{s['id']}/").json()
    assert detail["lines"][0]["returned"] == "1.000" and len(detail["returns"]) == 1
    # больше проданного за вычетом возвращённого — нельзя
    r = c.post(f"{A}/returns/", {"sale": s["id"], "reason": "defect", "payment_method": "cash", "lines": [{"product": mug.id, "quantity": "4"}]})
    assert r.status_code == 400 and r.json()["code"] == "bad_return"


def test_return_of_product_not_in_sale(employee_a, store_a, mug, coffee):
    c = client_for(employee_a)
    stock_in(c, store_a, [{"product": mug.id, "quantity": "1"}])
    s = sell(c, store_a, [{"product": mug.id, "quantity": "1"}]).json()
    r = c.post(f"{A}/returns/", {"sale": s["id"], "reason": "other", "payment_method": "cash", "lines": [{"product": coffee.id, "quantity": "1"}]})
    assert r.status_code == 400


def test_cancel_sale_admin_only_and_blocked_by_returns(employee_a, admin_a, store_a, mug):
    c = client_for(employee_a)
    stock_in(c, store_a, [{"product": mug.id, "quantity": "5"}])
    s = sell(c, store_a, [{"product": mug.id, "quantity": "2"}]).json()
    assert c.post(f"{A}/sales/{s['id']}/cancel/").status_code == 403
    ret = c.post(f"{A}/returns/", {"sale": s["id"], "reason": "mistake", "payment_method": "cash", "lines": [{"product": mug.id, "quantity": "1"}]}).json()
    a = client_for(admin_a)
    r = a.post(f"{A}/sales/{s['id']}/cancel/")
    assert r.status_code == 400 and r.json()["code"] == "has_returns"
    assert a.post(f"{A}/returns/{ret['id']}/cancel/").status_code == 200
    r = a.post(f"{A}/sales/{s['id']}/cancel/")
    assert r.status_code == 200 and r.json()["status"] == "draft"
    assert qty(mug, store_a) == 5


def test_list_summary_and_filters(employee_a, store_a, mug):
    c = client_for(employee_a)
    stock_in(c, store_a, [{"product": mug.id, "quantity": "10"}])
    s1 = sell(c, store_a, [{"product": mug.id, "quantity": "2"}], "cash").json()
    sell(c, store_a, [{"product": mug.id, "quantity": "1"}], "card")
    c.post(f"{A}/returns/", {"sale": s1["id"], "reason": "other", "payment_method": "cash", "lines": [{"product": mug.id, "quantity": "1"}]})
    data = c.get(f"{A}/sales/").json()
    assert data["summary"]["count"] == 2 and data["summary"]["total"] == "1050.00" and data["summary"]["returns"] == "350.00"
    assert data["summary"]["by_payment"] == {"cash": "700.00", "card": "350.00"}
    row = next(x for x in data["results"] if x["id"] == s1["id"])
    assert row["returned_total"] == "350.00" and row["lines_count"] == 1
    assert c.get(f"{A}/sales/?payment_method=card").json()["count"] == 1
    assert c.get(f"{A}/sales/?search=4600000000011").json()["count"] == 2


def test_isolation(employee_a, admin_b, store_a, mug):
    c = client_for(employee_a)
    stock_in(c, store_a, [{"product": mug.id, "quantity": "1"}])
    s = sell(c, store_a, [{"product": mug.id, "quantity": "1"}]).json()
    b = client_for(admin_b)
    assert b.get(f"/api/b/brand-b/sales/{s['id']}/").status_code == 404
    assert b.post("/api/b/brand-b/returns/", {"sale": s["id"], "reason": "other", "payment_method": "cash", "lines": []}).status_code == 400


def test_moves_link_to_sale(employee_a, store_a, mug):
    c = client_for(employee_a)
    stock_in(c, store_a, [{"product": mug.id, "quantity": "1"}])
    s = sell(c, store_a, [{"product": mug.id, "quantity": "1"}]).json()
    m = c.get(f"{A}/stock/moves/?product={mug.id}").json()["results"][0]
    assert (m["doc_path"], m["doc_id"], m["doc_title"]) == ("sales", s["id"], "Продажа")


# ---------- смешанная оплата и скидка на чек ----------

def test_split_payment(employee_a, store_a, mug):
    c = client_for(employee_a)
    stock_in(c, store_a, [{"product": mug.id, "quantity": "10"}])
    r = c.post(f"{A}/sales/", {"location": store_a.id, "lines": [{"product": mug.id, "quantity": "4"}],
                               "payments": [{"method": "cash", "amount": "1000"}, {"method": "card", "amount": "400"}]})
    assert r.status_code == 201, r.json()
    s = r.json()
    assert s["payment_method"] == "mixed" and s["payment_method_display"] == "Смешанная"
    assert [(x["method"], x["amount"]) for x in s["payments"]] == [("cash", "1000.00"), ("card", "400.00")]
    summary = c.get(f"{A}/sales/").json()["summary"]
    assert summary["by_payment"] == {"cash": "1000.00", "card": "400.00"}
    assert c.get(f"{A}/sales/?payment_method=card").json()["count"] == 1
    assert c.get(f"{A}/sales/?payment_method=mixed").json()["count"] == 1


def test_split_payment_must_match_total(employee_a, store_a, mug):
    c = client_for(employee_a)
    stock_in(c, store_a, [{"product": mug.id, "quantity": "10"}])
    r = c.post(f"{A}/sales/", {"location": store_a.id, "lines": [{"product": mug.id, "quantity": "1"}],
                               "payments": [{"method": "cash", "amount": "100"}, {"method": "card", "amount": "100"}]})
    assert r.status_code == 400 and r.json()["code"] == "bad_payments"
    r = c.post(f"{A}/sales/", {"location": store_a.id, "lines": [{"product": mug.id, "quantity": "1"}],
                               "payments": [{"method": "cash", "amount": "200"}, {"method": "cash", "amount": "150"}]})
    assert r.status_code == 400
    assert Sale.objects.count() == 0


def test_order_discount_allocated_and_reason_required(employee_a, store_a, mug, coffee):
    c = client_for(employee_a)
    stock_in(c, store_a, [{"product": mug.id, "quantity": "10"}, {"product": coffee.id, "quantity": "10"}])
    lines = [{"product": mug.id, "quantity": "1"}, {"product": coffee.id, "quantity": "1"}]  # 350 + 1200 = 1550
    r = sell(c, store_a, lines, order_discount="100")
    assert r.status_code == 400 and r.json()["code"] == "discount_reason_required"
    assert Sale.objects.count() == 0
    s = sell(c, store_a, lines, order_discount="100", discount_reason="Постоянный клиент").json()
    assert (s["subtotal"], s["order_discount"], s["discount_total"], s["total"]) == ("1550.00", "100.00", "100.00", "1450.00")
    assert s["discount_reason"] == "Постоянный клиент"
    shares = {l["sku"]: (l["order_discount"], l["amount"]) for l in s["lines"]}
    assert shares == {"M1": ("22.58", "327.42"), "C1": ("77.42", "1122.58")}
    # возврат кружки — по сумме строки с учётом её доли скидки
    r = c.post(f"{A}/returns/", {"sale": s["id"], "reason": "other", "payment_method": "cash", "lines": [{"product": mug.id, "quantity": "1"}]})
    assert r.json()["total"] == "327.42"


def test_order_discount_cannot_exceed_total(employee_a, store_a, mug):
    c = client_for(employee_a)
    stock_in(c, store_a, [{"product": mug.id, "quantity": "1"}])
    r = sell(c, store_a, [{"product": mug.id, "quantity": "1"}], order_discount="400", discount_reason="x")
    assert r.status_code == 400 and r.json()["code"] == "bad_discount"


def test_journal_filters_discount_and_comment(employee_a, store_a, mug):
    c = client_for(employee_a)
    stock_in(c, store_a, [{"product": mug.id, "quantity": "10"}])
    sell(c, store_a, [{"product": mug.id, "quantity": "1"}])
    sell(c, store_a, [{"product": mug.id, "quantity": "1", "discount": "35"}], discount_reason="Скол на ручке")
    sell(c, store_a, [{"product": mug.id, "quantity": "1"}], comment="Покупатель просил упаковку")
    d = c.get(f"{A}/sales/?has_discount=true").json()
    assert d["count"] == 1 and d["results"][0]["discount_reason"] == "Скол на ручке"
    assert d["summary"]["with_discount"] == 1
    assert c.get(f"{A}/sales/?has_comment=true").json()["results"][0]["comment"] == "Покупатель просил упаковку"
