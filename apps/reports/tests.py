from datetime import datetime, timedelta
from decimal import Decimal
from zoneinfo import ZoneInfo

import pytest
from django.utils import timezone

from apps.catalog.models import Category, Product
from apps.sales.models import Sale
from conftest import client_for

pytestmark = pytest.mark.django_db
A = "/api/b/brand-a"


@pytest.fixture
def cats(brand_a):
    return Category.objects.create(brand=brand_a, name="Посуда"), Category.objects.create(brand=brand_a, name="Текстиль")


@pytest.fixture
def mug(brand_a, cats):
    return Product.objects.create(brand=brand_a, category=cats[0], sku="M1", name="Кружка", price="300.00")


@pytest.fixture
def towel(brand_a, cats):
    return Product.objects.create(brand=brand_a, category=cats[1], sku="T1", name="Полотенце", price="500.00")


def stock_in(c, loc, lines, date=None):
    body = {"location": loc.id, "lines": lines, **({"date": date} if date else {})}
    r = c.post(f"{A}/receipts/", body).json()
    assert c.post(f"{A}/receipts/{r['id']}/post/").status_code == 200, r


def sell(c, loc, lines, **kw):
    r = c.post(f"{A}/sales/", {"location": loc.id, "payment_method": kw.pop("payment", "cash"), "lines": lines, **kw})
    assert r.status_code == 201, r.json()
    return r.json()


@pytest.fixture
def history(employee_a, wh_a, store_a, mug, towel):
    c = client_for(employee_a)
    stock_in(c, store_a, [{"product": mug.id, "quantity": "20"}, {"product": towel.id, "quantity": "10"}])
    s1 = sell(c, store_a, [{"product": mug.id, "quantity": "2"}, {"product": towel.id, "quantity": "1"}])  # 1100
    sell(c, store_a, [{"product": mug.id, "quantity": "1"}], payment="card", order_discount="30", discount_reason="Акция")  # 270
    c.post(f"{A}/returns/", {"sale": s1["id"], "reason": "defect", "payment_method": "cash", "lines": [{"product": mug.id, "quantity": "1"}]})
    return c


def test_summary(history):
    d = history.get(f"{A}/reports/summary/").json()
    assert d["today"]["checks"] == 2 and d["today"]["revenue"] == "1370.00"
    assert d["today"]["returns"] == "300.00" and d["today"]["net"] == "1070.00"
    assert len(d["daily"]) == 30 and d["daily"][-1]["revenue"] == "1370.00"
    assert d["top_products"][0]["sku"] == "M1"


def test_sales_by_category_and_product(history, cats):
    d = history.get(f"{A}/reports/sales/?group_by=category").json()
    by = {r["label"]: r for r in d["rows"]}
    assert by["Посуда"]["revenue"] == "870.00" and by["Посуда"]["discount"] == "30.00" and by["Посуда"]["returns"] == "300.00"
    assert by["Текстиль"]["revenue"] == "500.00"
    assert d["totals"]["revenue"] == "1370.00" and d["totals"]["net"] == "1070.00" and d["totals"]["checks"] == 2
    d = history.get(f"{A}/reports/sales/?group_by=product&category={cats[1].id}").json()
    assert [r["label"] for r in d["rows"]] == ["T1 Полотенце"] and d["totals"]["revenue"] == "500.00"


def test_sales_by_payment_and_day(history):
    d = history.get(f"{A}/reports/sales/?group_by=payment").json()
    by = {r["key"]: r for r in d["rows"]}
    assert by["cash"]["revenue"] == "1100.00" and by["card"]["revenue"] == "270.00" and by["cash"]["returns"] == "300.00"
    d = history.get(f"{A}/reports/sales/?group_by=day").json()
    assert len(d["rows"]) == 30 and d["rows"][-1]["checks"] == 2


def test_day_grouping_uses_brand_timezone(employee_a, brand_a, store_a, mug):
    """Продажа в 01:30 по Владивостоку — это «вчера» по UTC, но в отчёте — сегодняшний день бренда."""
    brand_a.timezone = "Asia/Vladivostok"
    brand_a.save()
    c = client_for(employee_a)
    stock_in(c, store_a, [{"product": mug.id, "quantity": "5"}], date="2026-03-09T12:00")
    s = sell(c, store_a, [{"product": mug.id, "quantity": "1"}])
    Sale.objects.filter(pk=s["id"]).update(date=datetime(2026, 3, 10, 1, 30, tzinfo=ZoneInfo("Asia/Vladivostok")))
    d = c.get(f"{A}/reports/sales/?group_by=day&date_from=2026-03-09&date_to=2026-03-10").json()
    assert [(r["key"], r["checks"]) for r in d["rows"]] == [("2026-03-09", 0), ("2026-03-10", 1)]


def test_discounts_report(history):
    d = history.get(f"{A}/reports/discounts/").json()
    assert d["totals"]["checks"] == 1 and d["totals"]["discount"] == "30.00"
    assert d["by_reason"][0]["label"] == "Акция"
    assert d["sales"][0]["reason"] == "Акция" and d["sales"][0]["percent"] == "10.0"


def test_turnover_balances(employee_a, wh_a, store_a, mug):
    c = client_for(employee_a)
    past = (timezone.localdate() - timedelta(days=40)).isoformat() + "T10:00"
    stock_in(c, wh_a, [{"product": mug.id, "quantity": "10"}], date=past)  # до периода
    stock_in(c, wh_a, [{"product": mug.id, "quantity": "5"}])
    t = c.post(f"{A}/transfers/", {"source": wh_a.id, "destination": store_a.id, "lines": [{"product": mug.id, "quantity": "4"}]}).json()
    c.post(f"{A}/transfers/{t['id']}/ship/")
    d = c.get(f"{A}/reports/turnover/?location={wh_a.id}").json()
    r = d["rows"][0]
    assert (r["opening"], r["in"], r["out"], r["closing"]) == ("10.000", "5.000", "4.000", "11.000")
    assert r["in_by"] == {"receipt": "5.000"} and r["out_by"] == {"transfer_out": "4.000"}
    # по всем складам: перемещение «в пути» уменьшило общий остаток
    assert c.get(f"{A}/reports/turnover/").json()["totals"]["closing"] == "11.000"


def test_stock_value_and_low_and_transit(employee_a, wh_a, store_a, mug, towel):
    c = client_for(employee_a)
    stock_in(c, wh_a, [{"product": mug.id, "quantity": "10"}, {"product": towel.id, "quantity": "2"}])
    d = c.get(f"{A}/reports/stock-value/").json()
    assert d["totals"]["value"] == "4000.00" and d["by_location"][0]["location"] == "Склад А1"
    c.patch(f"{A}/products/{mug.id}/stock/", [{"location": store_a.id, "min_quantity": "5"}], format="json")
    t = c.post(f"{A}/transfers/", {"source": wh_a.id, "destination": store_a.id, "lines": [{"product": mug.id, "quantity": "3"}]}).json()
    c.post(f"{A}/transfers/{t['id']}/ship/")
    low = c.get(f"{A}/reports/low-stock/").json()["rows"]
    assert low[0]["need"] == "5.000" and low[0]["in_transit"] == "3.000"
    tr = c.get(f"{A}/reports/in-transit/").json()["rows"]
    assert tr[0]["quantity"] == "3.000" and tr[0]["value"] == "900.00"


def test_discrepancies_and_inventory_results(employee_a, wh_a, store_a, mug):
    c = client_for(employee_a)
    stock_in(c, wh_a, [{"product": mug.id, "quantity": "10"}])
    t = c.post(f"{A}/transfers/", {"source": wh_a.id, "destination": store_a.id, "lines": [{"product": mug.id, "quantity": "5"}]}).json()
    c.post(f"{A}/transfers/{t['id']}/ship/")
    c.post(f"{A}/transfers/{t['id']}/receive/", {"lines": [{"product": mug.id, "quantity_received": "3"}]}, format="json")
    d = c.get(f"{A}/reports/transfer-discrepancies/").json()
    assert d["rows"][0]["diff"] == "2.000" and d["totals"]["value"] == "600.00"
    inv = c.post(f"{A}/inventories/", {"location": wh_a.id, "mode": "partial"}).json()
    c.post(f"{A}/inventories/{inv['id']}/count/", {"product": mug.id, "quantity": "4", "op": "set"}, format="json")
    c.post(f"{A}/inventories/{inv['id']}/post/")
    d = c.get(f"{A}/reports/inventory-results/").json()
    assert d["rows"][0]["shortage"] == "300.00" and d["totals"]["shortage"] == "300.00"


def test_reports_isolated(admin_b, history):
    c = client_for(admin_b)
    assert c.get("/api/b/brand-b/reports/summary/").json()["today"]["checks"] == 0
    assert c.get(f"{A}/reports/summary/").status_code == 404



def test_purchase_needs(employee_a, wh_a, store_a, mug, towel):
    c = client_for(employee_a)
    stock_in(c, store_a, [{"product": mug.id, "quantity": "30"}, {"product": towel.id, "quantity": "2"}])
    sell(c, store_a, [{"product": mug.id, "quantity": "30"}])            # кружка: 30 за 30 дней → 1 в день, осталось 0
    c.patch(f"{A}/products/{towel.id}/stock/", [{"location": store_a.id, "min_quantity": "5"}], format="json")  # продаж нет, но минимум 5
    d = c.get(f"{A}/reports/purchase/?location={wh_a.id}&days=30&cover=14").json()
    by = {r["sku"]: r for r in d["rows"]}
    assert by["M1"]["per_day"] == "1.00" and by["M1"]["order"] == "14.000" and by["M1"]["days_left"] == 0
    assert by["T1"]["order"] == "3.000" and by["T1"]["days_left"] is None   # до минимума точки: 5 − 2
    assert d["totals"]["products"] == 2 and d["totals"]["value"] == "5700.00"
    # минимум склада тоже учитывается
    c.patch(f"{A}/products/{towel.id}/stock/", [{"location": wh_a.id, "min_quantity": "10"}], format="json")
    d = c.get(f"{A}/reports/purchase/?location={wh_a.id}").json()
    assert {r["sku"]: r["order"] for r in d["rows"]}["T1"] == "13.000"
    s = c.get(f"{A}/reports/summary/").json()["purchase"]
    assert s["count"] == 2 and s["items"][0]["sku"] == "M1"
    assert c.get(f"{A}/export/report/purchase/").status_code == 200
