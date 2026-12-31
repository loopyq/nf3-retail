// Типы ответов /api/b/<бренд>/reports/… и общие утилиты отчётов.

export type Window = { checks: number; revenue: string; returns: string; net: string; avg: string };

export type Summary = {
  today: Window;
  yesterday: Window;
  week: Window;
  prev_week: Window;
  month: Window;
  prev_month: Window;
  daily: { date: string; revenue: string; checks: number }[];
  stores_today: { location: string; checks: number; revenue: string }[];
  top_products: { product: number; sku: string; name: string; quantity: string; revenue: string }[];
  low_stock: {
    count: number;
    items: { product: number; sku: string; name: string; location: string; quantity: string; min_quantity: string }[];
    by_store: { location: number; location_name: string; count: number }[];
  };
  in_transit: { transfers: number; quantity: string };
  purchase: { count: number; items: { product: number; sku: string; name: string; order: string; days_left: number | null; unit_display: string }[] };
  recent_docs: { title: string; path: string; id: number; number: string; status: string; updated_at: string; author: string | null }[];
};

export type SalesRow = { key: string | null; label: string; checks: number; quantity: string; revenue: string; discount: string; returns: string; net: string };
export type SalesReport = {
  date_from: string;
  date_to: string;
  group_by: string;
  totals: { checks: number; revenue: string; discount: string; returns: string; net: string; avg: string };
  rows: SalesRow[];
};

export const GROUPS: { value: string; label: string; time?: boolean }[] = [
  { value: "day", label: "По дням", time: true },
  { value: "week", label: "По неделям", time: true },
  { value: "month", label: "По месяцам", time: true },
  { value: "weekday", label: "По дням недели", time: true },
  { value: "hour", label: "По часам", time: true },
  { value: "location", label: "По точкам" },
  { value: "seller", label: "По продавцам" },
  { value: "payment", label: "По способам оплаты" },
  { value: "category", label: "По категориям" },
  { value: "product", label: "По товарам" },
];

export const REPORTS: { slug: string; title: string; hint: string }[] = [
  { slug: "sales", title: "Продажи", hint: "Выручка, чеки, скидки и возвраты по дням, точкам, продавцам, товарам, категориям и способам оплаты." },
  { slug: "discounts", title: "Скидки", hint: "Чеки со скидкой: причины, продавцы, доля скидок в продажах, комментарии к чекам." },
  { slug: "turnover", title: "Оборотная ведомость", hint: "Начальный остаток, приход, расход и конечный остаток по товарам за период." },
  { slug: "stock-value", title: "Стоимость остатков", hint: "Сколько товара на складах и точках в ценах продажи, по складам и категориям." },
  { slug: "purchase", title: "Заказ поставщику", hint: "Что докупить: продажи за период, остатки сети, на сколько дней хватит и рекомендуемое количество к заказу." },
  { slug: "low-stock", title: "Ниже минимума", hint: "Что заканчивается: остаток меньше минимального, сколько нужно и что уже едет." },
  { slug: "in-transit", title: "Товары в пути", hint: "Отправленные, но ещё не принятые перемещения и сколько дней они в пути." },
  { slug: "transfer-discrepancies", title: "Расхождения перемещений", hint: "Недостачи при приёмке перемещений: что, откуда и куда не доехало." },
  { slug: "inventory-results", title: "Результаты инвентаризаций", hint: "Излишки и недостачи по проведённым инвентаризациям." },
];

/** Изменение к прошлому периоду в процентах; null — сравнивать не с чем. */
export function delta(cur: string | number, prev: string | number): number | null {
  const c = Number(cur);
  const p = Number(prev);
  if (!p) return null;
  return ((c - p) / p) * 100;
}

const DAY = new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "short", timeZone: "UTC" });
/** «2026-10-18» → «18 окт.» (дата без времени — без пересчёта поясов). */
export function shortDate(iso: string) {
  const [y, m, d] = iso.split("-").map(Number);
  return DAY.format(new Date(Date.UTC(y, m - 1, d)));
}
