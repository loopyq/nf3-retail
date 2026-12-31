"""Загрузка и закрытая отдача файлов товаров."""

import io
from pathlib import Path
from urllib.parse import quote

from django.core.files.base import ContentFile
from django.http import HttpResponse
from PIL import Image, ImageOps, UnidentifiedImageError
from rest_framework.exceptions import ValidationError

MAX_IMAGE_BYTES = 15 * 1024 * 1024
MAX_FILE_BYTES = 50 * 1024 * 1024
THUMB_SIZE = (480, 480)
ALLOWED_IMAGE_FORMATS = {"JPEG", "PNG", "WEBP", "GIF"}


def check_image(upload):
    if upload.size > MAX_IMAGE_BYTES:
        raise ValidationError({"image": "Фото больше 15 МБ."})
    try:
        img = Image.open(upload)
        img.verify()
        fmt = img.format
    except (UnidentifiedImageError, OSError):
        raise ValidationError({"image": "Файл не похож на изображение."})
    finally:
        upload.seek(0)
    if fmt not in ALLOWED_IMAGE_FORMATS:
        raise ValidationError({"image": "Поддерживаются JPEG, PNG, WebP и GIF."})


def make_thumbnail(image_field) -> ContentFile:
    image_field.open("rb")
    with Image.open(image_field) as img:
        img = ImageOps.exif_transpose(img)
        img.thumbnail(THUMB_SIZE)
        if img.mode not in ("RGB", "L"):
            bg = Image.new("RGB", img.size, (27, 30, 33))
            bg.paste(img, mask=img.convert("RGBA").split()[-1])
            img = bg
        buf = io.BytesIO()
        img.convert("RGB").save(buf, "JPEG", quality=80, optimize=True)
    image_field.close()
    return ContentFile(buf.getvalue(), name="thumb.jpg")


def check_file(upload):
    if upload.size > MAX_FILE_BYTES:
        raise ValidationError({"file": "Файл больше 50 МБ."})


CONTENT_TYPES = {
    ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp", ".gif": "image/gif",
    ".pdf": "application/pdf", ".txt": "text/plain; charset=utf-8", ".csv": "text/csv; charset=utf-8",
    ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
}


def protected_response(file_field, download_name=None):
    """Отдать файл через nginx (X-Accel-Redirect) — Django уже проверил права."""
    name = file_field.name
    resp = HttpResponse()
    resp["X-Accel-Redirect"] = "/protected-media/" + quote(name)
    resp["Content-Type"] = CONTENT_TYPES.get(Path(name).suffix.lower(), "application/octet-stream")
    resp["Cache-Control"] = "private, max-age=86400"
    resp["X-Content-Type-Options"] = "nosniff"
    if download_name:
        resp["Content-Disposition"] = f"attachment; filename*=UTF-8''{quote(download_name)}"
    return resp
