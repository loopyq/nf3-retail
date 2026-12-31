from django.utils import timezone


class ResetTimezoneMiddleware:
    """Часовой пояс активирует проверка бренда; поток gunicorn переиспользуется — сбрасываем на каждом запросе."""

    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        timezone.deactivate()
        try:
            return self.get_response(request)
        finally:
            timezone.deactivate()
