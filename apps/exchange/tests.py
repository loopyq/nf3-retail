import io
import time
from decimal import Decimal

import pytest
from django.core.files.uploadedfile import SimpleUploadedFile
from openpyxl import Workbook, load_workbook

from apps.catalog.codes import is_valid_ean13
from apps.catalog.models import Attribute, AttributeOption, Category, CategoryAttribute, Product
from apps.inventory.models import Receipt
from conftest import client_for

pytestmark = pytest.mark.django_db
A = "/api/b/brand-a"


@pytest.fixture(autouse=True)
def _media(settings, tmp_path):
    settings.MEDIA_ROOT = tmp_path


def xlsx(rows, title_rows=0):
    wb = Workbook()
    ws = wb.active
    for _ in range(title_rows):
        ws.append(["Шапка отчёта"])
    for r in rows:
        ws.append(r)
    buf = io.BytesIO()
    wb.save(buf)
    return SimpleUploadedFile("import.xlsx", buf.getvalue(), content_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")


@pytest.fixture
def catalog(brand_a):
    dishes = Category.objects.create(brand=brand_a, name="Посуда", slug="posuda")
    mugs = Category.objects.create(brand=brand_a, name="Кружки", parent=dishes, slug="kruzhki")
    color = Attribute.objects.create(brand=brand_a, code="color", name="Цвет", type="choice")
    for v in ("Белый", "Чёрный"):
        AttributeOption.objects.create(attribute=color, value=v)
    vol = Attribute.objects.create(brand=brand_a, code="volume", name="Объём", type="number")
    CategoryAttribute.objects.create(category=mugs, attribute=color, is_required=True)
    CategoryAttribute.objects.create(category=mugs, attribute=vol)
    old = Product.objects.create(brand=brand_a, category=mugs, sku="M-1", barcode="4600000000011", name="Кружка старая", price=100,
                                 attributes={"color": "Белый"}, slug="kruzhka-staraya")
    return {"dishes": dishes, "mugs": mugs, "old": old}


def preview(c, kind, file, **data):
    return c.post(f"{A}/import/{kind}/preview/", {"file": file, **data}, format="multipart")


def commit(c, kind, token, **data):
    return c.post(f"{A}/import/{kind}/commit/", {"token": token, **data}, format="json")


# ---------- товары ----------

def test_products_import_create_update_and_errors(admin_a, catalog):
    c = client_for(admin_a)
    f = xlsx([
        ["Артикул", "Штрихкод", "Наименование", "Категория", "Ед.", "Цена", "Цвет", "Объём"],
        ["M-1", "", "", "", "", "120,50", "Чёрный", ""],  # обновить цену и цвет
        ["", "", "Кружка новая", "Посуда / Кружки", "шт", "350", "Белый", "0,35"],  # создать с автокодами
        ["", "", "Без категории", "", "шт", "10", "", ""],  # ошибка: нет категории
        ["", "", "Кружка без цвета", "Кружки", "шт", "10", "", ""],  # ошибка: обязательная характеристика
        ["", "", "Тарелка", "Несуществующая", "шт", "10", "", ""],  # ошибка: нет категории
        ["X-9", "", "Кружка", "Кружки", "литр", "10", "Белый", ""],  # ошибка: единица
    ], title_rows=2)
    r = preview(c, "products", f)
    assert r.status_code == 200, r.json()
    d = r.json()
    assert d["counts"] == {"update": 1, "create": 1} and d["errors_total"] == 4
    assert {e["row"] for e in d["errors"]} == {6, 7, 8, 9}
    r = commit(c, "products", d["token"])
    assert r.status_code == 200, r.json()
    assert r.json() == {"created": 1, "updated": 1, "skipped": 4}
    old = Product.objects.get(sku="M-1")
    assert old.price == Decimal("120.50") and old.attributes == {"color": "Чёрный"}
    new = Product.objects.get(name="Кружка новая")
    assert new.sku == "BRA-000001" and is_valid_ean13(new.barcode) and new.slug == "kruzhka-novaya"
    assert new.attributes == {"color": "Белый", "volume": 0.35}
    # история цены записана
    assert old.history.count() >= 2


def test_products_import_creates_categories_when_allowed(admin_a, catalog):
    c = client_for(admin_a)
    f = xlsx([["Наименование", "Категория", "Цена"], ["Полотенце", "Текстиль / Ванная", "500"]])
    d = preview(c, "products", f).json()
    assert d["errors_total"] == 1
    f = xlsx([["Наименование", "Категория", "Цена"], ["Полотенце", "Текстиль / Ванная", "500"]])
    d = preview(c, "products", f, create_categories="true").json()
    assert d["counts"]["new_categories"] == 1 and d["errors_total"] == 0
    commit(c, "products", d["token"], create_categories="true")
    cat = Product.objects.get(name="Полотенце").category
    assert cat.name == "Ванная" and cat.parent.name == "Текстиль" and cat.slug == "vannaya"


def test_products_import_admin_only_and_bad_file(employee_a, admin_a, catalog):
    f = xlsx([["Наименование"], ["X"]])
    assert preview(client_for(employee_a), "products", f).status_code == 403
    bad = SimpleUploadedFile("x.xlsx", b"not excel", content_type="application/octet-stream")
    r = preview(client_for(admin_a), "products", bad)
    assert r.status_code == 400 and r.json()["code"] == "bad_file"
    r = preview(client_for(admin_a), "products", xlsx([["что-то"], ["x"]]))
    assert r.status_code == 400


def test_export_reimport_roundtrip(admin_a, catalog):
    c = client_for(admin_a)
    resp = c.get(f"{A}/export/products/")
    assert resp.status_code == 200 and resp["Content-Type"].startswith("application/vnd.openxmlformats")
    wb = load_workbook(io.BytesIO(resp.content))
    ws = wb["Товары"]
    header = [c.value for c in ws[4]]
    assert header[:4] == ["Артикул", "Штрихкод", "Наименование", "Категория"] and "Цвет" in header
    row = [c.value for c in ws[5]]
    assert row[0] == "M-1" and row[3] == "Посуда / Кружки"
    ws.cell(row=5, column=header.index("Цена") + 1, value=777)
    buf = io.BytesIO()
    wb.save(buf)
    up = SimpleUploadedFile("back.xlsx", buf.getvalue())
    d = preview(c, "products", up).json()
    assert d["counts"] == {"update": 1} and d["errors_total"] == 0
    # без правок — «без изменений», ничего не обновляется
    up2 = SimpleUploadedFile("same.xlsx", resp.content)
    assert preview(c, "products", up2).json()["counts"] == {"unchanged": 1}
    commit(c, "products", d["token"])
    assert Product.objects.get(sku="M-1").price == Decimal("777.00")


def test_commit_token_required(admin_a, catalog):
    r = commit(client_for(admin_a), "products", "0" * 32)
    assert r.status_code == 400 and r.json()["code"] == "expired"


# ---------- поступление и инвентаризация ----------

def test_receipt_import_creates_draft(employee_a, wh_a, catalog):
    c = client_for(employee_a)
    f = xlsx([["Артикул", "Штрихкод", "Количество"], ["M-1", "", "5"], ["", "4600000000011", "3"], ["NOPE", "", "1"], ["M-1", "", "0"]])
    d = preview(c, "receipt", f, location=wh_a.id).json()
    assert d["counts"]["lines"] == 1 and d["counts"]["quantity"] == "8.000" and d["errors_total"] == 2
    r = commit(c, "receipt", d["token"], location=wh_a.id).json()
    doc = Receipt.objects.get(pk=r["document"])
    assert doc.status == "draft" and doc.lines.get().quantity == 8


def test_inventory_import_sets_counted(employee_a, wh_a, catalog):
    c = client_for(employee_a)
    inv = c.post(f"{A}/inventories/", {"location": wh_a.id, "mode": "partial"}).json()
    tpl = c.get(f"{A}/import/inventory/template/?inventory={inv['id']}")
    assert tpl.status_code == 200
    f = xlsx([["Артикул", "Наименование", "Учёт", "Факт"], ["M-1", "Кружка", 0, "4"], ["M-1", "Кружка", 0, "5"]])
    d = preview(c, "inventory", f, inventory=inv["id"]).json()
    assert d["counts"]["lines"] == 1 and d["errors_total"] == 1  # повтор факта — ошибка
    r = commit(c, "inventory", d["token"], inventory=inv["id"]).json()
    assert r["added"] == 1
    lines = c.get(f"{A}/inventories/{inv['id']}/").json()["lines"]
    assert lines[0]["quantity_counted"] == "4.000"


def test_import_isolated(admin_b, wh_a, catalog):
    f = xlsx([["Артикул", "Количество"], ["M-1", "1"]])
    c = client_for(admin_b)
    assert c.post("/api/b/brand-b/import/receipt/preview/", {"file": f, "location": wh_a.id}, format="multipart").status_code == 400
    assert c.post(f"{A}/import/receipt/preview/", {"file": f, "location": wh_a.id}, format="multipart").status_code == 404


# ---------- выгрузки ----------

def test_exports_open(admin_a, wh_a, store_a, catalog):
    c = client_for(admin_a)
    r = c.post(f"{A}/receipts/", {"location": store_a.id, "lines": [{"product": catalog["old"].id, "quantity": "5"}]}).json()
    c.post(f"{A}/receipts/{r['id']}/post/")
    s = c.post(f"{A}/sales/", {"location": store_a.id, "payment_method": "cash", "lines": [{"product": catalog["old"].id, "quantity": "1"}]}).json()
    urls = [
        "export/products/", "export/products-template/", "export/stock/", "export/sales/",
        f"export/doc/receipts/{r['id']}/", f"export/doc/sales/{s['id']}/",
        *[f"export/report/{x}/" for x in ("sales", "discounts", "turnover", "stock-value", "low-stock", "in-transit",
                                          "transfer-discrepancies", "inventory-results")],
        "import/receipt/template/",
    ]
    for u in urls:
        resp = c.get(f"{A}/{u}")
        assert resp.status_code == 200, (u, resp.status_code)
        load_workbook(io.BytesIO(resp.content))
    wb = load_workbook(io.BytesIO(c.get(f"{A}/export/report/sales/?group_by=location").content))
    ws = wb.active
    assert ws.cell(row=5, column=1).value == "Точка А1" and ws.cell(row=5, column=4).value == 100.0


def test_import_10k_products_is_fast(admin_a, catalog):
    rows = [["Наименование", "Категория", "Цена", "Цвет"]] + [[f"Кружка {i}", "Кружки", 100 + i % 50, "Белый"] for i in range(10000)]
    c = client_for(admin_a)
    t = time.monotonic()
    d = preview(c, "products", xlsx(rows)).json()
    assert d["counts"]["create"] == 10000
    r = commit(c, "products", d["token"]).json()
    took = time.monotonic() - t
    assert r["created"] == 10000
    assert took < 30, took
    assert Product.objects.filter(brand=catalog["old"].brand).values("slug").distinct().count() == 10001
