"""Чтение и запись .xlsx (openpyxl)."""

import io
import re
from dataclasses import dataclass
from decimal import Decimal, InvalidOperation
from urllib.parse import quote

from django.http import HttpResponse
from django.utils import timezone
from openpyxl import Workbook, load_workbook
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter

XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
MAX_ROWS = 20000

# ---------- запись ----------


@dataclass
class Col:
    header: str
    get: object  # ключ словаря или функция row -> значение
    kind: str = "text"  # text | money | qty | int | bool
    width: int | None = None


FORMATS = {"money": "#,##0.00", "qty": "#,##0.###", "int": "0"}
HEAD_FILL = PatternFill("solid", fgColor="2A2F34")


def _value(col, row):
    v = col.get(row) if callable(col.get) else row.get(col.get)
    if v is None or v == "":
        return None
    if col.kind in ("money", "qty"):
        try:
            return float(Decimal(str(v)))
        except (InvalidOperation, ValueError):
            return v
    if col.kind == "int":
        return int(v)
    if col.kind == "bool":
        return "да" if v else "нет"
    return str(v)


def build_workbook(title: str, subtitle: str, cols: list[Col], rows, sheet="Данные", extra_sheets=None) -> Workbook:
    """Потоковая запись (write_only): десятки тысяч строк без построения всей сетки ячеек в памяти."""
    from openpyxl.cell import WriteOnlyCell

    rows = list(rows)
    wb = Workbook(write_only=True)
    ws = wb.create_sheet(sheet[:31])
    # ширины — по заголовку и первым 300 строкам
    widths = [max(len(c.header), 6) for c in cols]
    for row in rows[:300]:
        for i, c in enumerate(cols):
            v = _value(c, row)
            if v is not None:
                widths[i] = max(widths[i], min(60, len(str(v))))
    for i, c in enumerate(cols, 1):
        ws.column_dimensions[get_column_letter(i)].width = c.width or min(60, widths[i - 1] + 2)
    head_row = 4
    ws.freeze_panes = f"A{head_row + 1}"
    ws.auto_filter.ref = f"A{head_row}:{get_column_letter(len(cols))}{head_row + max(len(rows), 1)}"

    def cell(v, **style):
        c = WriteOnlyCell(ws, value=v)
        for k, val in style.items():
            setattr(c, k, val)
        return c

    ws.append([cell(title, font=Font(bold=True, size=13))])
    ws.append([cell(subtitle, font=Font(italic=True, color="666666"))])
    ws.append([])
    head_font = Font(bold=True, color="FFFFFF")
    ws.append([cell(c.header, font=head_font, fill=HEAD_FILL, alignment=Alignment(vertical="center", wrap_text=True)) for c in cols])
    fmts = [FORMATS.get(c.kind) for c in cols]
    for row in rows:
        out = []
        for c, fmt in zip(cols, fmts):
            v = _value(c, row)
            if fmt and isinstance(v, (int, float)):
                out.append(cell(v, number_format=fmt))
            else:
                out.append(v)
        ws.append(out)
    for name, header, data in extra_sheets or []:
        es = wb.create_sheet(name[:31])
        for i in range(1, len(header) + 1):
            es.column_dimensions[get_column_letter(i)].width = 30
        es.append([cell(h, font=Font(bold=True)) for h in header])
        for d in data:
            es.append(d)
    return wb


def xlsx_response(wb: Workbook, filename: str) -> HttpResponse:
    buf = io.BytesIO()
    wb.save(buf)
    name = f"{filename} {timezone.localtime().strftime('%Y-%m-%d')}.xlsx"
    resp = HttpResponse(buf.getvalue(), content_type=XLSX)
    resp["Content-Disposition"] = f"attachment; filename*=UTF-8''{quote(name)}"
    return resp


def subtitle_now(extra=""):
    t = timezone.localtime().strftime("%d.%m.%Y %H:%M")
    return f"Сформировано {t}" + (f" · {extra}" if extra else "")


# ---------- чтение ----------


def norm(h) -> str:
    return re.sub(r"\s+", " ", str(h or "")).strip().lower().replace("ё", "е").rstrip(":*").strip()


class ReadError(Exception):
    pass


def read_rows(fileobj, known_headers: set[str]):
    """Строки листа как словари {заголовок_в_нижнем_регистре: значение}.
    Строка заголовков — первая, в которой встретился хоть один из known_headers (шапки отчётов пропускаются)."""
    try:
        wb = load_workbook(fileobj, read_only=True, data_only=True)
    except Exception:
        raise ReadError("Файл не читается как .xlsx. Сохраните его в Excel в формате «Книга Excel (.xlsx)».")
    ws = wb.worksheets[0]
    header, header_row = None, None
    out = []
    for i, values in enumerate(ws.iter_rows(values_only=True), 1):
        if header is None:
            names = [norm(v) for v in values]
            if any(n in known_headers for n in names):
                header, header_row = names, i
            elif i > 20:
                break
            continue
        if all(v is None or str(v).strip() == "" for v in values):
            continue
        if len(out) >= MAX_ROWS:
            raise ReadError(f"В файле больше {MAX_ROWS} строк — разбейте его на части.")
        out.append((i, {header[j]: v for j, v in enumerate(values) if j < len(header) and header[j]}))
    if header is None:
        raise ReadError("Не нашли строку заголовков. Скачайте шаблон и заполните его — названия колонок важны.")
    return header, out


def cell_str(v) -> str:
    if v is None:
        return ""
    if isinstance(v, float) and v.is_integer():
        v = int(v)
    return str(v).strip()


def cell_decimal(v):
    if v is None or (isinstance(v, str) and not v.strip()):
        return None
    if isinstance(v, (int, float)):
        return Decimal(str(v))
    try:
        return Decimal(str(v).replace(" ", "").replace(" ", "").replace(",", "."))
    except InvalidOperation:
        raise ValueError
