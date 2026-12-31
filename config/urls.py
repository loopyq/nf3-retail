from django.contrib import admin
from django.urls import include, path

admin.site.site_header = "nf3site — администрирование системы"
admin.site.site_title = "nf3site"

urlpatterns = [
    path("api/", include("apps.core.urls")),
    path("api/b/<slug:brand>/", include("apps.brands.urls")),
    path("api/b/<slug:brand>/", include("apps.catalog.urls")),
    path("api/b/<slug:brand>/", include("apps.inventory.urls")),
    path("api/b/<slug:brand>/", include("apps.sales.urls")),
    path("api/b/<slug:brand>/", include("apps.reports.urls")),
    path("api/b/<slug:brand>/", include("apps.exchange.urls")),
    path("django-admin/", admin.site.urls),
]
