from django.urls import path
from rest_framework.routers import DefaultRouter

from . import views

router = DefaultRouter()
router.include_root_view = False
router.register("attributes", views.AttributeViewSet)
router.register("categories", views.CategoryViewSet)
router.register("products", views.ProductViewSet)
router.register(r"products/(?P<product_pk>\d+)/images", views.ProductImageViewSet, basename="product-image")
router.register(r"products/(?P<product_pk>\d+)/files", views.ProductFileViewSet, basename="product-file")

urlpatterns = [
    path("media/<str:kind>/<int:pk>/", views.MediaView.as_view()),
] + router.urls
