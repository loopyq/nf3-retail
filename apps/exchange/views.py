import re
import time
import uuid
from pathlib import Path

from django.conf import settings
from rest_framework.exceptions import NotFound, PermissionDenied, ValidationError
from rest_framework.parsers import FormParser, JSONParser, MultiPartParser
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.brands.models import Location
from apps.brands.scoping import BrandMember, is_brand_admin
from apps.inventory.models import Inventory

from . import exporters
from .importers import ProductImporter, QuantityImporter, known_headers
from .xlsx import Col, ReadError, build_workbook, read_rows, xlsx_response

MAX_BYTES = 10 * 1024 * 1024
TOKEN_RE = re.compile(r"^[0-9a-f]{32}$")
KINDS = {"products", "receipt", "inventory"}


def _dir(brand) -> Path:
    d = Path(settings.MEDIA_ROOT) / "imports" / str(brand.id)
    d.mkdir(parents=True, exist_ok=True)
    # файлы предпросмотра живут сутки
    for f in d.glob("*.xlsx"):
        if time.time() - f.stat().st_mtime > 86400:
            f.unlink(missing_ok=True)
    return d


# ---------- выгрузки ----------


class ExportView(APIView):
    permission_classes = [BrandMember]

    def get(self, request, brand, what, kind=None, pk=None):
        b, p = request.brand, request.query_params
        if what == "products":
            wb, name = exporters.products_workbook(b, p), "Товары"
        elif what == "products-template":
            cat = p.get("category")
            wb, name = exporters.products_workbook(b, p, template=True, category_id=int(cat) if cat and cat.isdigit() else None), "Шаблон товаров"
        elif what == "stock":
            wb, name = exporters.stock_workbook(b, p), "Остатки"
        elif what == "sales":
            wb, name = exporters.sales_workbook(b, p), "Продажи"
        elif what == "doc":
            if kind not in (*exporters.DOC_MODELS, "sales"):
                raise NotFound()
            try:
                wb, name = exporters.document_workbook(b, kind, pk)
            except Exception:
                raise NotFound()
        elif what == "report":
            wb, name = exporters.report_workbook(request, brand, kind)
            if wb is None:
                raise ValidationError({"detail": "Не удалось сформировать отчёт — проверьте параметры."})
        else:
            raise NotFound()
        return xlsx_response(wb, name)


class TemplateView(APIView):
    """Шаблоны поступления и инвентаризации (инвентаризация — с товарами ведомости и учётом)."""

    permission_classes = [BrandMember]

    def get(self, request, brand, kind):
        cols = [Col("Артикул", "sku"), Col("Штрихкод", "barcode"), Col("Наименование", "name", width=40), Col("Ед.", "unit")]
        if kind == "receipt":
            cols.append(Col("Количество", "quantity", "qty"))
            wb = build_workbook("Поступление товара", "Укажите артикул или штрихкод и количество. Наименование — для удобства, при загрузке не учитывается.",
                                cols, [{"sku": "", "barcode": "", "name": "", "unit": "", "quantity": None}], sheet="Поступление")
            return xlsx_response(wb, "Шаблон поступления")
        if kind == "inventory":
            inv_id = request.query_params.get("inventory")
            doc = Inventory.objects.filter(brand=request.brand, pk=inv_id).select_related("location").first() if inv_id and inv_id.isdigit() else None
            if doc is None:
                raise ValidationError({"inventory": "Выберите инвентаризацию."})
            cols += [Col("Учёт", "book", "qty"), Col("Факт", "counted", "qty")]
            rows = [{"sku": l.product.sku, "barcode": l.product.barcode, "name": l.product.name, "unit": l.product.get_unit_display(),
                     "book": l.quantity_book, "counted": l.quantity_counted} for l in doc.lines.select_related("product")]
            wb = build_workbook(f"Инвентаризация {doc.number}", f"{doc.location.name}. Заполните колонку «Факт». Пустой факт — товар не считали.",
                                cols, rows, sheet=doc.number)
            return xlsx_response(wb, f"Инвентаризация {doc.number}")
        raise NotFound()


# ---------- импорт ----------


class ImportView(APIView):
    """POST import/<kind>/preview/ (файл + параметры) → токен и план; POST import/<kind>/commit/ {token, …} → результат."""

    permission_classes = [BrandMember]
    parser_classes = [MultiPartParser, FormParser, JSONParser]

    def _importer(self, request, kind, path):
        b, d = request.brand, request.data
        with open(path, "rb") as f:
            try:
                if kind == "products":
                    from apps.catalog.models import Attribute

                    extra = [a.name for a in Attribute.objects.filter(brand=b)] + [a.code for a in Attribute.objects.filter(brand=b)]
                    header, rows = read_rows(f, known_headers(extra))
                    return ProductImporter(b, header, rows, create_categories=str(d.get("create_categories")).lower() in ("true", "1"))
                header, rows = read_rows(f, known_headers())
                return QuantityImporter(b, header, rows, field="quantity" if kind == "receipt" else "counted")
            except ReadError as e:
                raise ValidationError({"detail": str(e), "code": "bad_file"})

    def _check_rights(self, request, kind):
        if kind == "products" and not is_brand_admin(request):
            raise PermissionDenied("Загружать товары может только администратор бренда.")
        if kind == "products" and str(request.data.get("create_categories")).lower() in ("true", "1") and not is_brand_admin(request):
            raise PermissionDenied("Создавать категории может только администратор бренда.")

    def _target(self, request, kind):
        d = request.data
        if kind == "receipt":
            loc = Location.objects.filter(brand=request.brand, pk=d.get("location"), is_active=True).first() if str(d.get("location", "")).isdigit() else None
            if loc is None:
                raise ValidationError({"location": "Выберите склад или точку."})
            return loc
        if kind == "inventory":
            doc = Inventory.objects.filter(brand=request.brand, pk=d.get("inventory")).first() if str(d.get("inventory", "")).isdigit() else None
            if doc is None:
                raise ValidationError({"inventory": "Выберите инвентаризацию."})
            if doc.status != "draft":
                raise ValidationError({"inventory": "Инвентаризация уже проведена."})
            return doc
        return None

    def post(self, request, brand, kind, step):
        if kind not in KINDS or step not in ("preview", "commit"):
            raise NotFound()
        self._check_rights(request, kind)
        target = self._target(request, kind)
        d = _dir(request.brand)
        if step == "preview":
            up = request.FILES.get("file")
            if up is None:
                raise ValidationError({"file": "Выберите файл .xlsx."})
            if up.size > MAX_BYTES:
                raise ValidationError({"file": "Файл больше 10 МБ."})
            token = uuid.uuid4().hex
            path = d / f"{token}.xlsx"
            with open(path, "wb") as f:
                for chunk in up.chunks():
                    f.write(chunk)
        else:
            token = str(request.data.get("token", ""))
            path = d / f"{token}.xlsx"
            if not TOKEN_RE.match(token) or not path.exists():
                raise ValidationError({"detail": "Файл предпросмотра не найден или устарел — загрузите его снова.", "code": "expired"})
        imp = self._importer(request, kind, path)
        plan, preview = imp.plan()
        if step == "preview":
            return Response({"token": token, **plan.payload(preview)})
        if not plan.ok:
            raise ValidationError({"detail": "В файле нет корректных строк для загрузки.", "code": "nothing"})
        if kind == "products":
            result = imp.commit(plan, request.user)
        elif kind == "receipt":
            result = imp.commit_receipt(plan, request.user, target, comment=str(request.data.get("comment", ""))[:500])
        else:
            result = imp.commit_inventory(plan, target)
        path.unlink(missing_ok=True)
        return Response({**result, "skipped": len(plan.errors)})
