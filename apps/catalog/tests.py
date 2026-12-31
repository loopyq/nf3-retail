import io

import pytest
from django.core.files.uploadedfile import SimpleUploadedFile
from PIL import Image

from apps.catalog.models import Attribute, AttributeOption, Category, CategoryAttribute, Product
from conftest import client_for

pytestmark = pytest.mark.django_db

A = "/api/b/brand-a"


@pytest.fixture(autouse=True)
def _media(settings, tmp_path):
    settings.MEDIA_ROOT = tmp_path


@pytest.fixture
def attrs(brand_a):
    color = Attribute.objects.create(brand=brand_a, code="color", name="Цвет", type="choice")
    for i, v in enumerate(["Красный", "Синий", "Белый"]):
        AttributeOption.objects.create(attribute=color, value=v, sort_order=i)
    power = Attribute.objects.create(brand=brand_a, code="power", name="Мощность", type="number", unit="Вт")
    wifi = Attribute.objects.create(brand=brand_a, code="wifi", name="Wi-Fi", type="bool")
    note = Attribute.objects.create(brand=brand_a, code="note", name="Примечание", type="string")
    return {"color": color, "power": power, "wifi": wifi, "note": note}


@pytest.fixture
def cats(brand_a, attrs):
    tech = Category.objects.create(brand=brand_a, name="Техника")
    kettles = Category.objects.create(brand=brand_a, name="Чайники", parent=tech)
    CategoryAttribute.objects.create(category=tech, attribute=attrs["color"], is_required=True)
    CategoryAttribute.objects.create(category=kettles, attribute=attrs["power"])
    CategoryAttribute.objects.create(category=kettles, attribute=attrs["wifi"])
    other = Category.objects.create(brand=brand_a, name="Прочее")
    return {"tech": tech, "kettles": kettles, "other": other}


def mk(brand, cat, sku, name, price=100, **attributes):
    return Product.objects.create(brand=brand, category=cat, sku=sku, name=name, price=price, attributes=attributes)


# ---------- характеристики и категории ----------

def test_choice_attribute_needs_options(admin_a):
    r = client_for(admin_a).post(f"{A}/attributes/", {"code": "size", "name": "Размер", "type": "choice"})
    assert r.status_code == 400 and "options" in r.json()


def test_attribute_code_is_immutable(admin_a, attrs):
    r = client_for(admin_a).patch(f"{A}/attributes/{attrs['power'].id}/", {"code": "watts"})
    assert r.status_code == 400


def test_cannot_change_type_or_drop_used_option(admin_a, brand_a, cats, attrs):
    mk(brand_a, cats["kettles"], "K1", "Чайник", color="Синий")
    c = client_for(admin_a)
    assert c.patch(f"{A}/attributes/{attrs['color'].id}/", {"type": "string"}).status_code == 400
    r = c.patch(f"{A}/attributes/{attrs['color'].id}/", {"options": ["Красный", "Белый"]})
    assert r.status_code == 400 and "Синий" in r.json()["options"][0]
    r = c.patch(f"{A}/attributes/{attrs['color'].id}/", {"options": ["Синий", "Чёрный"]})
    assert r.status_code == 200 and r.json()["options"] == ["Синий", "Чёрный"]


def test_employee_cannot_edit_catalog_structure(employee_a, cats):
    c = client_for(employee_a)
    assert c.get(f"{A}/categories/").status_code == 200
    assert c.post(f"{A}/categories/", {"name": "X"}).status_code == 403


def test_schema_is_inherited(employee_a, cats):
    data = client_for(employee_a).get(f"{A}/categories/{cats['kettles'].id}/schema/").json()
    assert [d["code"] for d in data] == ["color", "power", "wifi"]
    assert data[0]["inherited_from"] == "Техника" and data[0]["is_required"] is True
    assert data[0]["options"] == ["Красный", "Синий", "Белый"]


def test_category_cycle_rejected(admin_a, cats):
    r = client_for(admin_a).patch(f"{A}/categories/{cats['tech'].id}/", {"parent": cats["kettles"].id})
    assert r.status_code == 400


def test_category_attributes_saved_and_returned(admin_a, attrs):
    r = client_for(admin_a).post(
        f"{A}/categories/", {"name": "Лампы", "attributes": [{"attribute": attrs["power"].id, "is_required": True}]}
    )
    assert r.status_code == 201
    assert r.json()["attributes"] == [{"attribute": attrs["power"].id, "is_required": True}]


def test_category_with_products_cannot_be_deleted(admin_a, brand_a, cats):
    mk(brand_a, cats["other"], "P1", "Что-то")
    assert client_for(admin_a).delete(f"{A}/categories/{cats['other'].id}/").status_code == 400


def test_foreign_attribute_in_category_rejected(admin_a, brand_b):
    foreign = Attribute.objects.create(brand=brand_b, code="x", name="X")
    r = client_for(admin_a).post(f"{A}/categories/", {"name": "Y", "attributes": [{"attribute": foreign.id}]})
    assert r.status_code == 400


# ---------- товары ----------

def test_product_attributes_validated(employee_a, cats):
    c = client_for(employee_a)
    base = {"sku": "K-100", "name": "Чайник", "category": cats["kettles"].id, "price": "1990.00"}
    r = c.post(f"{A}/products/", {**base, "attributes": {"power": "много"}})
    assert r.status_code == 400
    errs = r.json()["attributes"]
    assert set(errs) == {"color", "power"}  # обязательный цвет не указан, мощность не число
    r = c.post(f"{A}/products/", {**base, "attributes": {"color": "Зелёный", "power": "2000"}})
    assert r.status_code == 400 and "color" in r.json()["attributes"]
    r = c.post(
        f"{A}/products/",
        {**base, "attributes": {"color": "Белый", "power": "2200,5", "wifi": "да", "note": "чужое", "junk": 1}},
    )
    assert r.status_code == 201, r.json()
    assert r.json()["attributes"] == {"color": "Белый", "power": 2200.5, "wifi": True}
    assert r.json()["category_path"] == "Техника / Чайники"


def test_sku_unique_within_brand_only(employee_a, admin_b, brand_a, brand_b, cats):
    mk(brand_a, cats["other"], "SAME", "A")
    r = client_for(employee_a).post(f"{A}/products/", {"sku": "SAME", "name": "B", "category": cats["other"].id})
    assert r.status_code == 400 and "sku" in r.json()
    cat_b = Category.objects.create(brand=brand_b, name="Б")
    r = client_for(admin_b).post("/api/b/brand-b/products/", {"sku": "SAME", "name": "B", "category": cat_b.id})
    assert r.status_code == 201


def test_product_with_foreign_category_rejected(employee_a, brand_b):
    cat_b = Category.objects.create(brand=brand_b, name="Б")
    r = client_for(employee_a).post(f"{A}/products/", {"sku": "X", "name": "X", "category": cat_b.id})
    assert r.status_code == 400 and "category" in r.json()


def test_foreign_product_invisible(admin_b, brand_a, cats):
    p = mk(brand_a, cats["other"], "P1", "Секрет")
    c = client_for(admin_b)
    assert c.get(f"/api/b/brand-b/products/{p.id}/").status_code == 404
    assert c.get("/api/b/brand-b/products/").json()["count"] == 0


def test_only_admin_deletes_products(employee_a, admin_a, brand_a, cats):
    p = mk(brand_a, cats["other"], "P1", "X")
    assert client_for(employee_a).delete(f"{A}/products/{p.id}/").status_code == 403
    assert client_for(admin_a).delete(f"{A}/products/{p.id}/").status_code == 204


# ---------- фильтры ----------

@pytest.fixture
def catalog(brand_a, cats):
    k = cats["kettles"]
    return [
        mk(brand_a, k, "K1", "Чайник стеклянный", 1500, color="Белый", power=1800, wifi=False),
        mk(brand_a, k, "K2", "Чайник умный", 4500, color="Синий", power=2200, wifi=True),
        mk(brand_a, k, "K3", "Чайник дорожный", 900, color="Красный", power=800),
        mk(brand_a, cats["tech"], "T1", "Пылесос", 9000, color="Белый"),
        mk(brand_a, cats["other"], "O1", "Коробка", 50),
    ]


def skus(resp):
    return sorted(x["sku"] for x in resp.json()["results"])


def test_filter_category_includes_children(employee_a, cats, catalog):
    c = client_for(employee_a)
    assert skus(c.get(f"{A}/products/?category={cats['tech'].id}")) == ["K1", "K2", "K3", "T1"]
    assert skus(c.get(f"{A}/products/?category={cats['kettles'].id}")) == ["K1", "K2", "K3"]


def test_filter_attributes(employee_a, catalog):
    c = client_for(employee_a)
    assert skus(c.get(f"{A}/products/?a.color=Белый&a.color=Синий")) == ["K1", "K2", "T1"]
    assert skus(c.get(f"{A}/products/?a.power__gte=1000&a.power__lte=2000")) == ["K1"]
    assert skus(c.get(f"{A}/products/?a.wifi=true")) == ["K2"]
    assert skus(c.get(f"{A}/products/?price_min=1000&price_max=5000")) == ["K1", "K2"]
    assert skus(c.get(f"{A}/products/?a.unknown=1")) == ["K1", "K2", "K3", "O1", "T1"]


def test_search_and_fuzzy(employee_a, catalog):
    c = client_for(employee_a)
    assert skus(c.get(f"{A}/products/?search=чайник")) == ["K1", "K2", "K3"]
    assert skus(c.get(f"{A}/products/?search=k2")) == ["K2"]
    assert "T1" in skus(c.get(f"{A}/products/?search=пылисос"))  # опечатка


def test_ordering(employee_a, catalog):
    r = client_for(employee_a).get(f"{A}/products/?ordering=-price")
    assert [x["sku"] for x in r.json()["results"]][:2] == ["T1", "K2"]


def test_facets(employee_a, cats, catalog):
    data = client_for(employee_a).get(f"{A}/products/facets/?category={cats['kettles'].id}").json()
    by = {f["code"]: f for f in data}
    assert by["color"]["values"] == [
        {"value": "Красный", "count": 1}, {"value": "Синий", "count": 1}, {"value": "Белый", "count": 1}
    ]
    assert (by["power"]["min"], by["power"]["max"]) == (800, 2200)
    assert by["wifi"]["values"] == [{"value": "true", "count": 1}, {"value": "false", "count": 1}]


# ---------- фото, файлы, история ----------

def png_upload(name="photo.png", size=(1200, 800)):
    buf = io.BytesIO()
    Image.new("RGB", size, (200, 30, 30)).save(buf, "PNG")
    return SimpleUploadedFile(name, buf.getvalue(), content_type="image/png")


def test_image_upload_thumbnail_and_protected_media(employee_a, admin_b, brand_a, cats):
    p = mk(brand_a, cats["other"], "P1", "X")
    c = client_for(employee_a)
    r = c.post(f"{A}/products/{p.id}/images/", {"image": [png_upload(), png_upload("b.png")]}, format="multipart")
    assert r.status_code == 201, r.json()
    first, second = r.json()
    assert first["is_main"] and not second["is_main"]
    img = p.images.get(pk=first["id"])
    with Image.open(img.thumbnail.path) as t:
        assert max(t.size) == 480
    resp = c.get(first["thumb_url"])
    assert resp.status_code == 200 and resp["X-Accel-Redirect"].startswith("/protected-media/brands/")
    assert client_for(admin_b).get(f"/api/b/brand-b/media/images/{first['id']}/").status_code == 404
    # удаление главного фото делает главным следующее
    assert c.delete(f"{A}/products/{p.id}/images/{first['id']}/").status_code == 204
    assert p.images.get().is_main


def test_not_an_image_rejected(employee_a, brand_a, cats):
    p = mk(brand_a, cats["other"], "P1", "X")
    bad = SimpleUploadedFile("x.png", b"not an image", content_type="image/png")
    r = client_for(employee_a).post(f"{A}/products/{p.id}/images/", {"image": bad}, format="multipart")
    assert r.status_code == 400


def test_file_upload_download_name(employee_a, brand_a, cats):
    p = mk(brand_a, cats["other"], "P1", "X")
    c = client_for(employee_a)
    up = SimpleUploadedFile("passport.pdf", b"%PDF-1.4 test", content_type="application/pdf")
    r = c.post(f"{A}/products/{p.id}/files/", {"file": up, "title": "Паспорт изделия.pdf"}, format="multipart")
    assert r.status_code == 201
    resp = c.get(r.json()["url"])
    assert "attachment" in resp["Content-Disposition"] and resp["Content-Type"] == "application/pdf"


def test_price_history(employee_a, cats):
    c = client_for(employee_a)
    r = c.post(f"{A}/products/", {"sku": "H1", "name": "Товар", "category": cats["other"].id, "price": "100"})
    pid = r.json()["id"]
    c.patch(f"{A}/products/{pid}/", {"price": "120.50"})
    hist = c.get(f"{A}/products/{pid}/history/").json()
    assert hist[0]["type"] == "changed"
    assert hist[0]["changes"] == [{"field": "price", "label": "Цена", "old": "100.00", "new": "120.50"}]
    assert hist[-1]["type"] == "created"


# ---------- автоматические коды и слаги ----------

from apps.catalog.codes import is_valid_ean13, slugify_ru  # noqa: E402


def test_slugify_ru():
    assert slugify_ru("Футболка с принтом № 10") == "futbolka-s-printom-10"
    assert slugify_ru("Чайник «Щука»") == "chaynik-schuka"
    assert slugify_ru("!!!") == "item"


def test_auto_sku_barcode_slug(employee_a, brand_a, cats):
    c = client_for(employee_a)
    r1 = c.post(f"{A}/products/", {"name": "Футболка белая", "category": cats["other"].id})
    r2 = c.post(f"{A}/products/", {"name": "Футболка белая", "category": cats["other"].id, "sku": "", "barcode": ""})
    assert r1.status_code == 201 and r2.status_code == 201, (r1.json(), r2.json())
    a, b = r1.json(), r2.json()
    assert a["sku"] == "BRA-000001" and b["sku"] == "BRA-000002"
    assert is_valid_ean13(a["barcode"]) and a["barcode"].startswith("200") and a["barcode"] != b["barcode"]
    assert a["slug"] == "futbolka-belaya" and b["slug"] == "futbolka-belaya-2"


def test_manual_codes_kept_and_sequence_skips_taken(employee_a, brand_a, cats):
    c = client_for(employee_a)
    mk(brand_a, cats["other"], "BRA-000001", "Занят вручную")
    r = c.post(f"{A}/products/", {"name": "Кружка", "category": cats["other"].id, "barcode": "4601234567893"}).json()
    assert r["sku"] == "BRA-000002" and r["barcode"] == "4601234567893"


def test_brand_sku_prefix(admin_a, cats):
    c = client_for(admin_a)
    assert c.patch(f"{A}/settings/", {"sku_prefix": "ts-"}).json()["sku_prefix"] == "TS-"
    assert c.patch(f"{A}/settings/", {"sku_prefix": "плохой"}).status_code == 400
    r = c.post(f"{A}/products/", {"name": "Тарелка", "category": cats["other"].id}).json()
    assert r["sku"] == "TS-000001"


def test_slug_stable_on_rename_and_validated(employee_a, cats):
    c = client_for(employee_a)
    p = c.post(f"{A}/products/", {"name": "Свитер", "category": cats["other"].id}).json()
    r = c.patch(f"{A}/products/{p['id']}/", {"name": "Свитер вязаный"}).json()
    assert r["slug"] == "sviter"  # ссылки на сайте не ломаются
    r = c.patch(f"{A}/products/{p['id']}/", {"slug": ""}).json()
    assert r["slug"] == "sviter-vyazanyy"  # пустое — пересоздать по названию
    assert c.patch(f"{A}/products/{p['id']}/", {"slug": "Плохой Слаг"}).status_code == 400
    other = c.post(f"{A}/products/", {"name": "Другое", "category": cats["other"].id}).json()
    assert c.patch(f"{A}/products/{other['id']}/", {"slug": "sviter-vyazanyy"}).status_code == 400


def test_category_slug(admin_a, admin_b):
    c = client_for(admin_a)
    a = c.post(f"{A}/categories/", {"name": "Бытовая техника"}).json()
    assert a["slug"] == "bytovaya-tehnika"
    assert c.post(f"{A}/categories/", {"name": "Бытовая техника"}).json()["slug"] == "bytovaya-tehnika-2"
    # в другом бренде тот же слаг свободен
    assert client_for(admin_b).post("/api/b/brand-b/categories/", {"name": "Бытовая техника"}).json()["slug"] == "bytovaya-tehnika"


def test_assign_barcodes(admin_a, employee_a, brand_a, cats):
    mk(brand_a, cats["other"], "X1", "Без кода")
    mk(brand_a, cats["other"], "X2", "Тоже без кода")
    assert client_for(employee_a).get(f"{A}/products/assign-barcodes/").json()["missing"] == 2
    assert client_for(employee_a).post(f"{A}/products/assign-barcodes/").status_code == 403
    r = client_for(admin_a).post(f"{A}/products/assign-barcodes/").json()
    assert r["assigned"] == 2
    assert all(is_valid_ean13(p.barcode) for p in Product.objects.filter(brand=brand_a))
