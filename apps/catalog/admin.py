from django.contrib import admin
from simple_history.admin import SimpleHistoryAdmin

from .models import Attribute, Category, Product


# Только для владельца системы (аварийный доступ). Администраторы брендов работают в своей панели.
@admin.register(Category)
class CategoryAdmin(admin.ModelAdmin):
    list_display = ("name", "brand", "parent", "sort_order")
    list_filter = ("brand",)
    search_fields = ("name",)


@admin.register(Attribute)
class AttributeAdmin(admin.ModelAdmin):
    list_display = ("name", "code", "type", "brand")
    list_filter = ("brand", "type")


@admin.register(Product)
class ProductAdmin(SimpleHistoryAdmin):
    list_display = ("sku", "name", "brand", "category", "price", "is_active")
    list_filter = ("brand", "is_active")
    search_fields = ("sku", "name", "barcode")
    raw_id_fields = ("category", "created_by", "updated_by")
