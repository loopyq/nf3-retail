const money = new Intl.NumberFormat("ru-RU", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const number = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 3 });

export const fmtMoney = (v: string | number) => money.format(Number(v));
export const fmtNumber = (v: string | number) => number.format(Number(v));

// API бренда отдаёт даты уже в часовом поясе бренда (2026-10-18T09:30:00+10:00).
// Показываем «настенное» время как есть — без пересчёта в пояс браузера.
const ISO = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/;

export function fmtDateTime(iso: string | null) {
  const m = iso ? ISO.exec(iso) : null;
  if (!m) return "—";
  return m[4] ? `${m[3]}.${m[2]}.${m[1]}, ${m[4]}:${m[5]}` : `${m[3]}.${m[2]}.${m[1]}`;
}

export function fmtDate(iso: string | null) {
  const m = iso ? ISO.exec(iso) : null;
  return m ? `${m[3]}.${m[2]}.${m[1]}` : "—";
}

/** Значение для <input type="datetime-local"> из даты API (в поясе бренда). */
export function toLocalInput(iso: string) {
  return iso.slice(0, 16);
}

/** «Сейчас» в часовом поясе бренда — для новой даты документа. */
export function nowInTz(tz: string) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone: tz,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(new Date())
      .map((p) => [p.type, p.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}

export function fmtSize(bytes: number) {
  if (bytes < 1024) return `${bytes} Б`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} КБ`;
  return `${(bytes / 1024 / 1024).toFixed(1).replace(".", ",")} МБ`;
}

export function fmtAttr(value: unknown, type: string, unit = "") {
  if (value === undefined || value === null || value === "") return "—";
  if (type === "bool") return value ? "да" : "нет";
  if (type === "number") return `${fmtNumber(value as number)}${unit ? ` ${unit}` : ""}`;
  return String(value);
}

/** Плоский список категорий → упорядоченный список с глубиной (для дерева и select). */
export function flattenTree<T extends { id: number; parent: number | null; sort_order: number; name: string }>(
  items: T[],
): (T & { depth: number })[] {
  const children = new Map<number | null, T[]>();
  for (const c of items) {
    const list = children.get(c.parent) ?? [];
    list.push(c);
    children.set(c.parent, list);
  }
  for (const list of children.values()) list.sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name, "ru"));
  const out: (T & { depth: number })[] = [];
  const walk = (parent: number | null, depth: number) => {
    for (const c of children.get(parent) ?? []) {
      out.push({ ...c, depth });
      walk(c.id, depth + 1);
    }
  };
  walk(null, 0);
  return out;
}
