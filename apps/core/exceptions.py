from django.db.models import ProtectedError
from rest_framework import status
from rest_framework.response import Response
from rest_framework.views import exception_handler as drf_exception_handler


def exception_handler(exc, context):
    """Добавляет в ответ машинный код ошибки (not_authenticated, permission_denied, not_found…),
    чтобы фронтенд отличал «не вошёл» от «нет прав» без разбора текста."""
    if isinstance(exc, ProtectedError):
        return Response(
            {"detail": "Удалить нельзя: на запись ссылаются другие данные (движения, документы). Её можно отключить.",
             "code": "protected"},
            status=status.HTTP_400_BAD_REQUEST,
        )
    response = drf_exception_handler(exc, context)
    if response is not None and isinstance(response.data, dict) and "detail" in response.data:
        codes = exc.get_codes() if hasattr(exc, "get_codes") else None
        if isinstance(codes, str):
            response.data["code"] = codes
    return response
