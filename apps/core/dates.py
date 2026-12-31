from django.utils import timezone


def local_iso(dt):
    """Дата для ответов, собранных вручную (не через сериализатор): в активном поясе бренда."""
    return timezone.localtime(dt).isoformat() if dt else None
