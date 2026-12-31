from django.urls import path

from . import views

urlpatterns = [
    path("reports/summary/", views.SummaryView.as_view()),
    path("reports/sales/", views.SalesReportView.as_view()),
    path("reports/discounts/", views.DiscountsReportView.as_view()),
    path("reports/turnover/", views.TurnoverView.as_view()),
    path("reports/stock-value/", views.StockValueView.as_view()),
    path("reports/in-transit/", views.InTransitView.as_view()),
    path("reports/transfer-discrepancies/", views.TransferDiscrepanciesView.as_view()),
    path("reports/inventory-results/", views.InventoryResultsView.as_view()),
    path("reports/low-stock/", views.LowStockView.as_view()),
    path("reports/purchase/", views.PurchaseNeedsView.as_view()),
]
