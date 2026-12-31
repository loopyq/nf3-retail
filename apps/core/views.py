from django.conf import settings
from django.contrib.auth import authenticate, login, logout
from django.db import connection
from django.utils.decorators import method_decorator
from django.views.decorators.csrf import csrf_protect, ensure_csrf_cookie
from rest_framework import status
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.brands.models import Brand, Membership


class HealthView(APIView):
    permission_classes = [AllowAny]
    authentication_classes = []

    def get(self, request):
        with connection.cursor() as cur:
            cur.execute("SELECT 1")
        return Response({"status": "ok", "db": "ok"})


def user_payload(user):
    if user.is_superuser:
        brands = [
            {"slug": b.slug, "name": b.name, "role": Membership.Role.ADMIN, "timezone": b.timezone}
            for b in Brand.objects.filter(is_active=True)
        ]
    else:
        brands = [
            {"slug": m.brand.slug, "name": m.brand.name, "role": m.role, "timezone": m.brand.timezone}
            for m in Membership.objects.filter(user=user, is_active=True, brand__is_active=True)
            .select_related("brand")
            .order_by("brand__name")
        ]
    return {
        "id": user.id,
        "username": user.username,
        "full_name": user.get_full_name() or user.username,
        "is_superuser": user.is_superuser,
        "brands": brands,
    }


@method_decorator(ensure_csrf_cookie, name="get")
class CsrfView(APIView):
    permission_classes = [AllowAny]

    def get(self, request):
        return Response({"ok": True})


@method_decorator(csrf_protect, name="post")
class LoginView(APIView):
    permission_classes = [AllowAny]

    def post(self, request):
        username = (request.data.get("username") or "").strip()
        password = request.data.get("password") or ""
        user = authenticate(request, username=username, password=password)
        if user is None:
            if getattr(request, "axes_locked_out", False):
                return Response(
                    {"detail": "Слишком много неудачных попыток. Попробуйте через 30 минут."},
                    status=status.HTTP_429_TOO_MANY_REQUESTS,
                )
            return Response({"detail": "Неверный логин или пароль."}, status=status.HTTP_400_BAD_REQUEST)
        login(request, user)
        return Response(user_payload(user))


def demo_user(role):
    """Демо-учётка бренда settings.DEMO_BRAND для роли; только обычный участник, не суперпользователь."""
    username = settings.DEMO_USERS.get(role)
    if not username:
        return None
    m = (
        Membership.objects.filter(
            user__username=username, user__is_active=True, user__is_superuser=False, user__is_staff=False,
            brand__slug=settings.DEMO_BRAND, brand__is_active=True, role=role, is_active=True,
        )
        .select_related("user")
        .first()
    )
    return m.user if m else None


@method_decorator(csrf_protect, name="post")
class DemoLoginView(APIView):
    """Вход в демо-бренд одной кнопкой с главной страницы — без публикации паролей демо-учёток."""

    permission_classes = [AllowAny]

    def get(self, request):
        return Response({role: demo_user(role) is not None for role in settings.DEMO_USERS})

    def post(self, request):
        user = demo_user(request.data.get("role"))
        if user is None:
            return Response({"detail": "Демо-доступ сейчас выключен."}, status=status.HTTP_404_NOT_FOUND)
        login(request, user, backend="django.contrib.auth.backends.ModelBackend")
        return Response(user_payload(user))


class LogoutView(APIView):
    def post(self, request):
        logout(request)
        return Response(status=status.HTTP_204_NO_CONTENT)


class MeView(APIView):
    def get(self, request):
        return Response(user_payload(request.user))


def csrf_failure(request, reason=""):
    """Ошибка CSRF в формате API, а не HTML-страница Django."""
    from django.http import JsonResponse

    return JsonResponse(
        {"detail": "Сессия устарела. Обновите страницу и повторите действие.", "code": "csrf_failed"}, status=403
    )
