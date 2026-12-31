import type { MetadataRoute } from "next";

// Индексируется только главная-презентация; рабочие разделы закрыты (и без входа всё равно недоступны).
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [{ userAgent: "*", allow: "/$", disallow: ["/b/", "/login", "/api/", "/django-admin/"] }],
    sitemap: "https://example.org/sitemap.xml",
    host: "https://example.org",
  };
}
