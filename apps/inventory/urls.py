from django.urls import path
from rest_framework.routers import DefaultRouter

from . import views

router = DefaultRouter()
router.include_root_view = False
router.register("receipts", views.ReceiptViewSet, basename="receipt")
router.register("writeoffs", views.WriteOffViewSet, basename="writeoff")
router.register("transfers", views.TransferViewSet, basename="transfer")
router.register("inventories", views.InventoryViewSet, basename="inventory")

urlpatterns = [
    path("stock/", views.StockMatrixView.as_view()),
    path("stock/moves/", views.StockMovesView.as_view()),
    path("products/<int:pk>/stock/", views.ProductStockView.as_view()),
] + router.urls
