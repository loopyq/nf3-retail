export type SP = Record<string, string | string[] | undefined>;

const PASS = new Set(["search", "category", "price_min", "price_max", "is_active", "ordering", "page"]);

/** Параметры страницы → строка запроса к API (только разрешённые ключи и a.<код>). */
export function toApiQuery(sp: SP): URLSearchParams {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(sp)) {
    if (!(PASS.has(k) || k.startsWith("a."))) continue;
    for (const item of Array.isArray(v) ? v : [v]) if (item) q.append(k, item);
  }
  return q;
}

/** Ссылка на ту же страницу с изменёнными параметрами (null — убрать). */
export function hrefWith(path: string, sp: SP, changes: Record<string, string | null>, opts: { dropAttrs?: boolean } = {}) {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(sp)) for (const item of Array.isArray(v) ? v : [v]) if (item) q.append(k, item);
  if (opts.dropAttrs) for (const k of [...q.keys()]) if (k.startsWith("a.")) q.delete(k);
  for (const [k, v] of Object.entries(changes)) {
    q.delete(k);
    if (v !== null && v !== "") q.set(k, v);
  }
  if (!("page" in changes)) q.delete("page");
  const s = q.toString();
  return s ? `${path}?${s}` : path;
}

export function first(v: string | string[] | undefined): string {
  return Array.isArray(v) ? (v[0] ?? "") : (v ?? "");
}

export function all(v: string | string[] | undefined): string[] {
  return Array.isArray(v) ? v : v ? [v] : [];
}
