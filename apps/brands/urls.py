from django.urls import path
from rest_framework.routers import DefaultRouter

from . import views

router = DefaultRouter(trailing_slash=True)
router.include_root_view = False
router.register("locations", views.LocationViewSet)
router.register("members", views.MemberViewSet)

urlpatterns = [path("settings/", views.BrandSettingsView.as_view())] + router.urls
