// Запросы к Django из серверных компонентов (SSR). Идём напрямую на gunicorn, минуя nginx,
// и пробрасываем cookie пользователя — Django сам проверяет сессию и права.
import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { cache } from "react";
import type { BrandRef, Me } from "./types";

const BASE = process.env.API_INTERNAL_URL ?? "http://127.0.0.1:8020";

export async function serverApi<T>(path: string): Promise<T> {
  const jar = await cookies();
  const res = await fetch(`${BASE}/api${path}`, {
    cache: "no-store",
    headers: { Accept: "application/json", Cookie: jar.toString(), "X-Forwarded-Proto": "https" },
  });
  if (res.ok) return res.json() as Promise<T>;
  if (res.status === 404) notFound();
  if (res.status === 403) {
    const body = await res.json().catch(() => ({}));
    if (body?.code === "not_authenticated") redirect("/login");
    redirect("/");
  }
  throw new Error(`API ${path}: ${res.status}`);
}

/** Текущий пользователь — один запрос на рендер, сколько бы компонентов его ни спросили. */
export const getMe = cache(() => serverApi<Me>("/auth/me/"));

/** Бренд из URL среди доступных пользователю, иначе 404. */
export async function getBrand(slug: string): Promise<BrandRef> {
  const me = await getMe();
  const brand = me.brands.find((b) => b.slug === slug);
  if (!brand) notFound();
  return brand;
}
