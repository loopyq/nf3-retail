import Link from "next/link";
import AutoSubmit from "@/components/AutoSubmit";
import { flattenTree } from "@/lib/format";
import { first, hrefWith, type SP } from "@/lib/query";
import type { Category, Location } from "@/lib/types";

function iso(d: Date) {
  return d.toISOString().slice(0, 10);
}

/** Быстрые периоды считаются от «сегодня» бренда, переданного сервером. */
function presets(today: string) {
  const t = new Date(today + "T00:00:00Z");
  const back = (n: number) => iso(new Date(t.getTime() - (n - 1) * 86400000));
  const monthStart = today.slice(0, 8) + "01";
  return [
    { label: "Сегодня", from: today, to: today },
    { label: "7 дней", from: back(7), to: today },
    { label: "30 дней", from: back(30), to: today },
    { label: "90 дней", from: back(90), to: today },
    { label: "Этот месяц", from: monthStart, to: today },
  ];
}

export default function ReportFilters({
  path,
  sp,
  dateFrom,
  dateTo,
  today,
  locations,
  categories,
  withPeriod = true,
  extra,
  storesOnly,
}: {
  path: string;
  sp: SP;
  dateFrom?: string;
  dateTo?: string;
  today: string;
  locations?: Location[];
  categories?: Category[];
  withPeriod?: boolean;
  extra?: React.ReactNode;
  storesOnly?: boolean;
}) {
  const locs = (locations ?? []).filter((l) => !storesOnly || l.kind === "store");
  return (
    <div className="report-filters">
      {withPeriod && (
        <nav className="segmented" aria-label="Период">
          {presets(today).map((p) => (
            <Link
              key={p.label}
              href={hrefWith(path, sp, { date_from: p.from, date_to: p.to })}
              role="radio"
              aria-checked={dateFrom === p.from && dateTo === p.to}
              className="seg-link"
            >
              {p.label}
            </Link>
          ))}
        </nav>
      )}
      <form id="report-form" method="get" action={path} className="filter-bar" style={{ margin: 0 }}>
        <AutoSubmit formId="report-form" />
        {withPeriod && (
          <label className="date-range">
            <span className="faint">с</span>
            <input className="input num" type="date" name="date_from" defaultValue={dateFrom} aria-label="Дата с" />
            <span className="faint">по</span>
            <input className="input num" type="date" name="date_to" defaultValue={dateTo} aria-label="Дата по" />
          </label>
        )}
        {locations && (
          <select className="select" name="location" defaultValue={first(sp.location)} aria-label="Склад или точка">
            <option value="">{storesOnly ? "Все точки" : "Все склады и точки"}</option>
            {locs.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        )}
        {categories && (
          <select className="select" name="category" defaultValue={first(sp.category)} aria-label="Категория">
            <option value="">Все категории</option>
            {flattenTree(categories).map((c) => (
              <option key={c.id} value={c.id}>
                {"  ".repeat(c.depth)}
                {c.name}
              </option>
            ))}
          </select>
        )}
        {extra}
        <button className="btn" type="submit">
          Показать
        </button>
      </form>
    </div>
  );
}
