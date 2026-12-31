from django.contrib import admin

from .models import Brand, Location, Membership


class MembershipInline(admin.TabularInline):
    model = Membership
    extra = 1
    autocomplete_fields = ["user"]


class LocationInline(admin.TabularInline):
    model = Location
    extra = 0


@admin.register(Brand)
class BrandAdmin(admin.ModelAdmin):
    list_display = ("name", "slug", "is_active", "created_at")
    list_filter = ("is_active",)
    search_fields = ("name", "slug")
    prepopulated_fields = {"slug": ("name",)}
    inlines = [MembershipInline, LocationInline]


@admin.register(Membership)
class MembershipAdmin(admin.ModelAdmin):
    list_display = ("user", "brand", "role", "is_active")
    list_filter = ("brand", "role", "is_active")
    search_fields = ("user__username", "brand__name")
    autocomplete_fields = ["user"]
