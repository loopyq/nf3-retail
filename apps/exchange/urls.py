from django.urls import path

from . import views

urlpatterns = [
    path("export/<str:what>/", views.ExportView.as_view()),
    path("export/<str:what>/<str:kind>/", views.ExportView.as_view()),
    path("export/<str:what>/<str:kind>/<int:pk>/", views.ExportView.as_view()),
    path("import/<str:kind>/template/", views.TemplateView.as_view()),
    path("import/<str:kind>/<str:step>/", views.ImportView.as_view()),
]
