import Link from "next/link";
import { notFound } from "next/navigation";
import BarSeries from "@/components/charts/BarSeries";
import ExportButton, { exportQuery } from "@/components/ExportButton";
import Pager from "@/components/Pager";
import ReportFilters from "@/components/reports/ReportFilters";
import PurchaseTable, { type PurchaseRow } from "@/components/reports/PurchaseTable";
import { fmtDateTime, fmtMoney, fmtNumber, nowInTz } from "@/lib/format";
import { first, hrefWith, type SP } from "@/lib/query";
import { GROUPS, REPORTS, shortDate, type SalesReport } from "@/lib/reports";
import { getBrand, serverApi } from "@/lib/server-api";
import type { Category, Location } from "@/lib/types";

export async function generateMetadata({ params }: { params: Promise<{ report: string }> }) {
  const { report } = await params;
  return { title: REPORTS.find((r) => r.slug === report)?.title ?? "Отчёт" };
}

type Ctx = { brand: string; sp: SP; path: string; today: string; q: (keys: string[]) => string };

export default async function ReportPage({ params, searchParams }: { params: Promise<{ brand: string; report: string }>; searchParams: Promise<SP> }) {
  const { brand, report } = await params;
  const meta = REPORTS.find((r) => r.slug === report);
  if (!meta) notFound();
  const sp = await searchParams;
  const b = await getBrand(brand);
  const ctx: Ctx = {
    brand,
    sp,
    path: `/b/${brand}/reports/${report}`,
    today: nowInTz(b.timezone).slice(0, 10),
    q: (keys) => {
      const u = new URLSearchParams();
      for (const k of keys) if (first(sp[k])) u.set(k, first(sp[k]));
      return u.toString();
    },
  };
  const body =
    report === "sales" ? <Sales {...ctx} /> :
    report === "discounts" ? <Discounts {...ctx} /> :
    report === "turnover" ? <Turnover {...ctx} /> :
    report === "stock-value" ? <StockValue {...ctx} /> :
    report === "low-stock" ? <LowStock {...ctx} /> :
    report === "purchase" ? <Purchase {...ctx} /> :
    report === "in-transit" ? <InTransit {...ctx} /> :
    report === "transfer-discrepancies" ? <Discrepancies {...ctx} /> :
    <Inventories {...ctx} />;

  return (
    <>
      <nav className="crumbs" aria-label="Путь">
        <Link href={`/b/${brand}/reports`}>Отчёты</Link>
        <span aria-hidden>/</span>
        <span>{meta.title}</span>
      </nav>
      <div className="page-head">
        <div>
          <h1>{meta.title}</h1>
          <p>{meta.hint}</p>
        </div>
        <ExportButton href={`/api/b/${brand}/export/report/${report}/${exportQuery(sp)}`} />
      </div>
      {body}
    </>
  );
}

function Kv({ items }: { items: { label: string; value: React.ReactNode; sub?: React.ReactNode }[] }) {
  return (
    <div className="kv" style={{ marginBottom: 16 }}>
      {items.map((i) => (
        <div key={i.label}>
          <div className="label">{i.label}</div>
          <div className="value">{i.value}</div>
          {i.sub && <div className="faint" style={{ fontSize: 13 }}>{i.sub}</div>}
        </div>
      ))}
    </div>
  );
}

function Empty({ text }: { text: string }) {
  return (
    <div className="panel">
      <div className="empty">
        <p style={{ margin: 0 }}>{text}</p>
      </div>
    </div>
  );
}

// ---------- продажи ----------

async function Sales({ brand, sp, path, today, q }: Ctx) {
  const group = first(sp.group_by) || "day";
  const [d, locations, categories] = await Promise.all([
    serverApi<SalesReport>(`/b/${brand}/reports/sales/?${q(["date_from", "date_to", "location", "category", "group_by"])}`),
    serverApi<Location[]>(`/b/${brand}/locations/`),
    serverApi<Category[]>(`/b/${brand}/categories/`),
  ]);
  const isTime = GROUPS.find((g) => g.value === group)?.time;
  const chartRows = isTime ? d.rows : d.rows.slice(0, 15);
  const label = (r: (typeof d.rows)[number]) => (group === "day" && r.key ? shortDate(r.key) : group === "week" && r.key ? `с ${shortDate(r.key)}` : group === "month" && r.key ? r.key.slice(0, 7) : r.label);
  const t = d.totals;

  return (
    <>
      <ReportFilters
        path={path}
        sp={sp}
        dateFrom={d.date_from}
        dateTo={d.date_to}
        today={today}
        locations={locations}
        categories={categories}
        storesOnly
        extra={
          <select className="select" name="group_by" defaultValue={group} aria-label="Группировка">
            {GROUPS.map((g) => (
              <option key={g.value} value={g.value}>
                {g.label}
              </option>
            ))}
          </select>
        }
      />
      <Kv
        items={[
          { label: "Чистая выручка", value: fmtMoney(t.net), sub: `продажи ${fmtMoney(t.revenue)} − возвраты ${fmtMoney(t.returns)}` },
          { label: "Чеков", value: t.checks },
          { label: "Средний чек", value: fmtMoney(t.avg) },
          { label: "Скидки", value: fmtMoney(t.discount) },
        ]}
      />
      {d.rows.length === 0 ? (
        <Empty text="За период продаж нет." />
      ) : (
        <>
          <section className="panel" style={{ marginBottom: 16 }}>
            <div className="panel-head">
              <h2>Чистая выручка{!isTime && d.rows.length > 15 ? " — первые 15" : ""}</h2>
            </div>
            <div className="panel-body">
              <BarSeries
                ariaLabel={`Чистая выручка ${GROUPS.find((g) => g.value === group)?.label.toLowerCase()}`}
                orientation={isTime ? "columns" : "bars"}
                data={chartRows.map((r) => ({ label: label(r), value: Number(r.net), hint: `${label(r)} · чеков ${r.checks}` }))}
              />
            </div>
          </section>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>{GROUPS.find((g) => g.value === group)?.label.replace("По ", "")}</th>
                  <th className="r">Чеков</th>
                  <th className="r">Кол-во</th>
                  <th className="r">Продажи</th>
                  <th className="r">Скидки</th>
                  <th className="r">Возвраты</th>
                  <th className="r">Чистая выручка</th>
                  <th className="r">Доля</th>
                </tr>
              </thead>
              <tbody>
                {d.rows.map((r) => (
                  <tr key={r.key ?? r.label}>
                    <td>
                      {group === "product" && r.key ? (
                        <Link className="row-link" href={`/b/${brand}/products/${r.key}`}>
                          {r.label}
                        </Link>
                      ) : group === "day" && r.key ? (
                        <Link className="row-link" href={`/b/${brand}/sales?date_from=${r.key}&date_to=${r.key}`}>
                          {label(r)}
                        </Link>
                      ) : (
                        label(r)
                      )}
                    </td>
                    <td className="r num">{r.checks}</td>
                    <td className="r num muted">{fmtNumber(r.quantity)}</td>
                    <td className="r num">{fmtMoney(r.revenue)}</td>
                    <td className="r num muted">{Number(r.discount) ? fmtMoney(r.discount) : "—"}</td>
                    <td className={`r num${Number(r.returns) ? " text-danger" : " faint"}`}>{Number(r.returns) ? fmtMoney(r.returns) : "—"}</td>
                    <td className="r num" style={{ fontWeight: 600 }}>
                      {fmtMoney(r.net)}
                    </td>
                    <td className="r num faint">{Number(t.net) ? `${((Number(r.net) / Number(t.net)) * 100).toLocaleString("ru-RU", { maximumFractionDigits: 1 })}%` : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </>
  );
}

// ---------- скидки ----------

type DiscountsData = {
  date_from: string;
  date_to: string;
  totals: { checks: number; discount: string; share_of_sales: string };
  by_reason: { label: string; checks: number; discount: string; share: string }[];
  by_seller: { label: string; checks: number; discount: string; share: string }[];
  sales: { id: number; number: string; date: string; location: string; seller: string | null; subtotal: string; discount: string; total: string; percent: string; reason: string; comment: string }[];
};

async function Discounts({ brand, sp, path, today, q }: Ctx) {
  const [d, locations] = await Promise.all([
    serverApi<DiscountsData>(`/b/${brand}/reports/discounts/?${q(["date_from", "date_to", "location", "reason"])}`),
    serverApi<Location[]>(`/b/${brand}/locations/`),
  ]);
  const reason = first(sp.reason);
  const grp = (title: string, rows: DiscountsData["by_reason"], linkReason?: boolean) => (
    <section className="panel">
      <div className="panel-head">
        <h2>{title}</h2>
      </div>
      <table className="table">
        <thead>
          <tr>
            <th />
            <th className="r">Чеков</th>
            <th className="r">Скидка</th>
            <th className="r">% от суммы чеков</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.label}>
              <td>
                {linkReason ? (
                  <Link className="row-link" href={`${path}?${new URLSearchParams({ ...(first(sp.date_from) && { date_from: first(sp.date_from) }), ...(first(sp.date_to) && { date_to: first(sp.date_to) }), reason: r.label })}`}>
                    {r.label}
                  </Link>
                ) : (
                  r.label
                )}
              </td>
              <td className="r num">{r.checks}</td>
              <td className="r num">{fmtMoney(r.discount)}</td>
              <td className="r num faint">{r.share}%</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );

  return (
    <>
      <ReportFilters path={path} sp={sp} dateFrom={d.date_from} dateTo={d.date_to} today={today} locations={locations} storesOnly
        extra={reason ? <input type="hidden" name="reason" value={reason} /> : undefined} />
      {reason && (
        <p className="muted" style={{ margin: "0 0 12px" }}>
          Причина: <strong style={{ color: "var(--text)" }}>{reason}</strong>{" "}
          <Link className="row-link" href={`${path}?${q(["date_from", "date_to", "location"])}`}>
            показать все
          </Link>
        </p>
      )}
      <Kv
        items={[
          { label: "Чеков со скидкой", value: d.totals.checks },
          { label: "Сумма скидок", value: fmtMoney(d.totals.discount) },
          { label: "Доля скидок в продажах", value: `${d.totals.share_of_sales}%` },
        ]}
      />
      {d.totals.checks === 0 ? (
        <Empty text="За период чеков со скидкой нет." />
      ) : (
        <>
          <div className="dash-grid" style={{ marginTop: 0, marginBottom: 16 }}>
            {grp("По причинам", d.by_reason, true)}
            {grp("По продавцам", d.by_seller)}
          </div>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Чек</th>
                  <th>Дата</th>
                  <th>Точка</th>
                  <th>Продавец</th>
                  <th className="r">Без скидки</th>
                  <th className="r">Скидка</th>
                  <th className="r">%</th>
                  <th>Причина и комментарий</th>
                </tr>
              </thead>
              <tbody>
                {d.sales.map((x) => (
                  <tr key={x.id}>
                    <td>
                      <Link className="row-link num" href={`/b/${brand}/sales/${x.id}`}>
                        {x.number}
                      </Link>
                    </td>
                    <td className="num muted">{fmtDateTime(x.date)}</td>
                    <td>{x.location}</td>
                    <td className="muted">{x.seller ?? "—"}</td>
                    <td className="r num muted">{fmtMoney(x.subtotal)}</td>
                    <td className="r num">{fmtMoney(x.discount)}</td>
                    <td className={`r num${Number(x.percent) >= 20 ? " text-danger" : " faint"}`}>{x.percent}</td>
                    <td style={{ maxWidth: 340 }}>
                      {x.reason || <span className="faint">без причины</span>}
                      {x.comment && <div className="faint" style={{ fontSize: 12.5 }}>{x.comment}</div>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="faint" style={{ fontSize: 13, marginTop: 8 }}>
            Отсортировано по сумме скидки. Скидка от 20% выделена.
          </p>
        </>
      )}
    </>
  );
}

// ---------- оборотная ведомость ----------

type TurnoverData = {
  date_from: string;
  date_to: string;
  in_types: Record<string, string>;
  out_types: Record<string, string>;
  count: number;
  totals: { opening: string; in: string; out: string; closing: string };
  rows: { product: number; sku: string; name: string; category: string; unit_display: string; opening: string; in: string; out: string; closing: string; in_by: Record<string, string>; out_by: Record<string, string> }[];
};

async function Turnover({ brand, sp, path, today, q }: Ctx) {
  const [d, locations, categories] = await Promise.all([
    serverApi<TurnoverData>(`/b/${brand}/reports/turnover/?${q(["date_from", "date_to", "location", "category", "search", "page"])}`),
    serverApi<Location[]>(`/b/${brand}/locations/`),
    serverApi<Category[]>(`/b/${brand}/categories/`),
  ]);
  const breakdown = (by: Record<string, string>, names: Record<string, string>) =>
    Object.entries(by).map(([k, v]) => `${names[k] ?? k}: ${fmtNumber(v)}`).join("\n");

  return (
    <>
      <ReportFilters
        path={path}
        sp={sp}
        dateFrom={d.date_from}
        dateTo={d.date_to}
        today={today}
        locations={locations}
        categories={categories}
        extra={<input className="input" type="search" name="search" defaultValue={first(sp.search)} placeholder="Товар или артикул" aria-label="Товар" style={{ width: 200 }} />}
      />
      <Kv
        items={[
          { label: "На начало", value: fmtNumber(d.totals.opening) },
          { label: "Приход", value: <span className="text-ok">+{fmtNumber(d.totals.in)}</span> },
          { label: "Расход", value: <span className="text-danger">−{fmtNumber(d.totals.out)}</span> },
          { label: "На конец", value: fmtNumber(d.totals.closing) },
        ]}
      />
      {d.rows.length === 0 ? (
        <Empty text="Движений по условиям нет." />
      ) : (
        <div className="table-wrap stock-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Товар</th>
                <th className="r">На начало</th>
                <th className="r">Приход</th>
                <th className="r">Расход</th>
                <th className="r">На конец</th>
                <th>Ед.</th>
              </tr>
            </thead>
            <tbody>
              {d.rows.map((r) => (
                <tr key={r.product}>
                  <td>
                    <Link className="row-link" href={`/b/${brand}/products/${r.product}`}>
                      {r.name}
                    </Link>
                    <div className="faint" style={{ fontSize: 12 }}>
                      <span className="num">{r.sku}</span> · {r.category}
                    </div>
                  </td>
                  <td className="r num muted">{fmtNumber(r.opening)}</td>
                  <td className={`r num${Number(r.in) ? " text-ok" : " faint"}`} title={breakdown(r.in_by, d.in_types)}>
                    {Number(r.in) ? `+${fmtNumber(r.in)}` : "—"}
                  </td>
                  <td className={`r num${Number(r.out) ? " text-danger" : " faint"}`} title={breakdown(r.out_by, d.out_types)}>
                    {Number(r.out) ? `−${fmtNumber(r.out)}` : "—"}
                  </td>
                  <td className="r num" style={{ fontWeight: 600 }}>
                    {fmtNumber(r.closing)}
                  </td>
                  <td className="muted">{r.unit_display}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td className="label">Итого по всем {d.count} товарам</td>
                <td className="r num">{fmtNumber(d.totals.opening)}</td>
                <td className="r num">+{fmtNumber(d.totals.in)}</td>
                <td className="r num">−{fmtNumber(d.totals.out)}</td>
                <td className="r num">{fmtNumber(d.totals.closing)}</td>
                <td />
              </tr>
            </tfoot>
          </table>
        </div>
      )}
      <Pager page={Number(first(sp.page)) || 1} count={d.count} pageSize={200} href={(n) => hrefWith(path, sp, { page: String(n) })} />
      <p className="faint" style={{ fontSize: 13, marginTop: 8 }}>
        Наведите на приход или расход — покажется, из каких документов он сложился. По всем складам товар «в пути» в остаток не входит.
      </p>
    </>
  );
}

// ---------- стоимость остатков ----------

type StockValueData = {
  totals: { value: string; quantity: string; products: number };
  by_location: { location: string; kind: string; positions: number; quantity: string; value: string }[];
  by_category: { category: string; positions: number; quantity: string; value: string }[];
};

async function StockValue({ brand }: Ctx) {
  const d = await serverApi<StockValueData>(`/b/${brand}/reports/stock-value/`);
  const table = (title: string, rows: { name: string; sub?: string; positions: number; quantity: string; value: string }[]) => (
    <section className="panel">
      <div className="panel-head">
        <h2>{title}</h2>
      </div>
      <div className="panel-body" style={{ paddingBottom: 0 }}>
        <BarSeries ariaLabel={`Стоимость остатков: ${title.toLowerCase()}`} orientation="bars" data={rows.map((r) => ({ label: r.name, value: Number(r.value) }))} />
      </div>
      <table className="table">
        <thead>
          <tr>
            <th />
            <th className="r">Позиций</th>
            <th className="r">Кол-во</th>
            <th className="r">Стоимость</th>
            <th className="r">Доля</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.name}>
              <td>
                {r.name}
                {r.sub && <span className="faint"> · {r.sub}</span>}
              </td>
              <td className="r num muted">{r.positions}</td>
              <td className="r num muted">{fmtNumber(r.quantity)}</td>
              <td className="r num">{fmtMoney(r.value)}</td>
              <td className="r num faint">{Number(d.totals.value) ? `${((Number(r.value) / Number(d.totals.value)) * 100).toLocaleString("ru-RU", { maximumFractionDigits: 1 })}%` : "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
  return (
    <>
      <Kv
        items={[
          { label: "Стоимость остатков", value: fmtMoney(d.totals.value), sub: "в ценах продажи" },
          { label: "Единиц товара", value: fmtNumber(d.totals.quantity) },
          { label: "Товаров в наличии", value: d.totals.products },
        ]}
      />
      <div className="dash-grid" style={{ marginTop: 0 }}>
        {table("По складам и точкам", d.by_location.map((r) => ({ name: r.location, sub: r.kind === "store" ? "точка" : "склад", ...r })))}
        {table("По категориям", d.by_category.map((r) => ({ name: r.category, ...r })))}
      </div>
    </>
  );
}

// ---------- заказ поставщику ----------

type PurchaseData = {
  warehouse: number | null;
  warehouse_name: string | null;
  warehouses: { id: number; name: string }[];
  days: number;
  cover: number;
  totals: { products: number; quantity: string; value: string };
  rows: PurchaseRow[];
};

async function Purchase({ brand, sp, path, today, q }: Ctx) {
  const [d, categories] = await Promise.all([
    serverApi<PurchaseData>(`/b/${brand}/reports/purchase/?${q(["location", "days", "cover", "category", "search", "only_order"])}`),
    serverApi<Category[]>(`/b/${brand}/categories/`),
  ]);
  return (
    <>
      <ReportFilters
        path={path}
        sp={sp}
        today={today}
        withPeriod={false}
        categories={categories}
        extra={
          <>
            <label className="field-inline">
              <span className="faint">Куда приходовать</span>
              <select className="select" name="location" defaultValue={d.warehouse ?? ""} aria-label="Склад-получатель">
                {d.warehouses.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="field-inline">
              <span className="faint">Продажи за</span>
              <select className="select" name="days" defaultValue={String(d.days)} aria-label="Период продаж">
                {[7, 14, 30, 60, 90].map((n) => (
                  <option key={n} value={n}>
                    {n} дн.
                  </option>
                ))}
              </select>
            </label>
            <label className="field-inline">
              <span className="faint">Запас на</span>
              <select className="select" name="cover" defaultValue={String(d.cover)} aria-label="Запас на дней">
                {[7, 14, 21, 30, 45, 60].map((n) => (
                  <option key={n} value={n}>
                    {n} дн.
                  </option>
                ))}
              </select>
            </label>
            <input className="input" type="search" name="search" defaultValue={first(sp.search)} placeholder="Товар или артикул" aria-label="Товар" style={{ width: 180 }} />
            <label className="check">
              <input type="checkbox" name="only_order" value="false" defaultChecked={first(sp.only_order) === "false"} />
              Все товары
            </label>
          </>
        }
      />
      <Kv
        items={[
          { label: "Позиций к заказу", value: d.totals.products },
          { label: "Единиц", value: fmtNumber(d.totals.quantity) },
          { label: "В ценах продажи", value: fmtMoney(d.totals.value) },
        ]}
      />
      {d.rows.length === 0 ? (
        <Empty text="Заказывать нечего: остатков хватает на выбранный запас дней и до минимумов." />
      ) : (
        <PurchaseTable key={`${d.warehouse}-${d.days}-${d.cover}-${d.rows.length}`} brand={brand} rows={d.rows} warehouse={d.warehouse} warehouseName={d.warehouse_name} days={d.days} />
      )}
      <p className="muted" style={{ fontSize: 14, marginTop: 10 }}>
        Как считается: продажи за период минус возвраты делятся на число дней. Цель — запас на выбранное число дней, но не меньше суммы минимумов
        всех точек и складов. Заказать = цель − (остатки на всех складах и точках + в пути).
      </p>
    </>
  );
}

// ---------- ниже минимума, в пути, расхождения, инвентаризации ----------

async function LowStock({ brand, sp, path, today, q }: Ctx) {
  const [d, locations] = await Promise.all([
    serverApi<{ rows: { product: number; sku: string; name: string; unit_display: string; location_id: number; location: string; quantity: string; min_quantity: string; need: string; in_transit: string }[] }>(
      `/b/${brand}/reports/low-stock/?${q(["location"])}`,
    ),
    serverApi<Location[]>(`/b/${brand}/locations/`),
  ]);
  return (
    <>
      <ReportFilters path={path} sp={sp} today={today} locations={locations} withPeriod={false} />
      {d.rows.length === 0 ? (
        <Empty text="Все остатки не ниже минимальных." />
      ) : (
        <>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Склад / точка</th>
                  <th>Товар</th>
                  <th className="r">Остаток</th>
                  <th className="r">Минимум</th>
                  <th className="r">Не хватает</th>
                  <th className="r">Уже в пути</th>
                </tr>
              </thead>
              <tbody>
                {d.rows.map((r) => {
                  const covered = Number(r.in_transit) >= Number(r.need);
                  return (
                    <tr key={`${r.location_id}-${r.product}`}>
                      <td>
                        {r.location}
                        <div>
                          <Link className="cell-sub row-link" href={`/b/${brand}/replenish?destination=${r.location_id}`}>
                            пополнить →
                          </Link>
                        </div>
                      </td>
                      <td>
                        <Link className="row-link" href={`/b/${brand}/products/${r.product}`}>
                          {r.name}
                        </Link>
                        <div className="faint num" style={{ fontSize: 12 }}>
                          {r.sku}
                        </div>
                      </td>
                      <td className="r num text-danger">{fmtNumber(r.quantity)}</td>
                      <td className="r num muted">{fmtNumber(r.min_quantity)}</td>
                      <td className="r num">
                        {fmtNumber(r.need)} <span className="faint">{r.unit_display}</span>
                      </td>
                      <td className={`r num${Number(r.in_transit) ? (covered ? " text-ok" : "") : " faint"}`}>
                        {Number(r.in_transit) ? `${fmtNumber(r.in_transit)}${covered ? " — хватит" : ""}` : "—"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="muted" style={{ fontSize: 14, marginTop: 10 }}>
            «Пополнить» подберёт, откуда взять каждый товар: со складов, а если там нет — с других точек, не оставляя их пустыми.
          </p>
        </>
      )}
    </>
  );
}

async function InTransit({ brand }: Ctx) {
  const d = await serverApi<{ rows: { transfer: number; number: string; source: string; destination: string; shipped_at: string; days: number | null; product: number; sku: string; name: string; unit_display: string; quantity: string; value: string }[] }>(
    `/b/${brand}/reports/in-transit/`,
  );
  const total = d.rows.reduce((s, r) => s + Number(r.value), 0);
  return (
    <>
      <Kv items={[{ label: "Строк в пути", value: d.rows.length }, { label: "Стоимость в пути", value: fmtMoney(total) }]} />
      {d.rows.length === 0 ? (
        <Empty text="Сейчас ничего не едет." />
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Перемещение</th>
                <th>Маршрут</th>
                <th>Отправлено</th>
                <th className="r">Дней</th>
                <th>Товар</th>
                <th className="r">Кол-во</th>
                <th className="r">Стоимость</th>
              </tr>
            </thead>
            <tbody>
              {d.rows.map((r, i) => (
                <tr key={i}>
                  <td>
                    <Link className="row-link num" href={`/b/${brand}/docs/transfers/${r.transfer}`}>
                      {r.number}
                    </Link>
                  </td>
                  <td>
                    {r.source} <span className="faint">→</span> {r.destination}
                  </td>
                  <td className="num muted">{fmtDateTime(r.shipped_at)}</td>
                  <td className={`r num${(r.days ?? 0) >= 3 ? " text-danger" : " muted"}`}>{r.days ?? "—"}</td>
                  <td>
                    {r.name} <span className="faint num">{r.sku}</span>
                  </td>
                  <td className="r num">
                    {fmtNumber(r.quantity)} <span className="faint">{r.unit_display}</span>
                  </td>
                  <td className="r num">{fmtMoney(r.value)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

async function Discrepancies({ brand, sp, path, today, q }: Ctx) {
  const d = await serverApi<{ date_from: string; date_to: string; totals: { value: string; lines: number }; rows: { transfer: number; number: string; received_at: string; source: string; destination: string; received_by: string | null; product: number; sku: string; name: string; unit_display: string; sent: string; received: string; diff: string; value: string }[] }>(
    `/b/${brand}/reports/transfer-discrepancies/?${q(["date_from", "date_to"])}`,
  );
  return (
    <>
      <ReportFilters path={path} sp={sp} dateFrom={d.date_from} dateTo={d.date_to} today={today} />
      <Kv items={[{ label: "Строк с недостачей", value: d.totals.lines }, { label: "Недостача на сумму", value: <span className="text-danger">{fmtMoney(d.totals.value)}</span> }]} />
      {d.rows.length === 0 ? (
        <Empty text="За период все перемещения приняты без недостач." />
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Перемещение</th>
                <th>Принято</th>
                <th>Маршрут</th>
                <th>Товар</th>
                <th className="r">Отправлено</th>
                <th className="r">Принято</th>
                <th className="r">Недостача</th>
                <th className="r">Сумма</th>
              </tr>
            </thead>
            <tbody>
              {d.rows.map((r, i) => (
                <tr key={i}>
                  <td>
                    <Link className="row-link num" href={`/b/${brand}/docs/transfers/${r.transfer}`}>
                      {r.number}
                    </Link>
                  </td>
                  <td className="num muted">
                    {fmtDateTime(r.received_at)}
                    {r.received_by && <div className="faint" style={{ fontSize: 12 }}>{r.received_by}</div>}
                  </td>
                  <td>
                    {r.source} <span className="faint">→</span> {r.destination}
                  </td>
                  <td>
                    {r.name} <span className="faint num">{r.sku}</span>
                  </td>
                  <td className="r num muted">{fmtNumber(r.sent)}</td>
                  <td className="r num muted">{fmtNumber(r.received)}</td>
                  <td className="r num text-danger">−{fmtNumber(r.diff)}</td>
                  <td className="r num text-danger">{fmtMoney(r.value)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

async function Inventories({ brand, sp, path, today, q }: Ctx) {
  const d = await serverApi<{ date_from: string; date_to: string; totals: { surplus: string; shortage: string }; rows: { id: number; number: string; date: string; location: string; mode: string; author: string | null; lines: number; diff_lines: number; surplus: string; shortage: string }[] }>(
    `/b/${brand}/reports/inventory-results/?${q(["date_from", "date_to"])}`,
  );
  return (
    <>
      <ReportFilters path={path} sp={sp} dateFrom={d.date_from} dateTo={d.date_to} today={today} />
      <Kv
        items={[
          { label: "Инвентаризаций", value: d.rows.length },
          { label: "Излишки", value: <span className="text-ok">+{fmtMoney(d.totals.surplus)}</span> },
          { label: "Недостачи", value: <span className="text-danger">−{fmtMoney(d.totals.shortage)}</span> },
        ]}
      />
      {d.rows.length === 0 ? (
        <Empty text="За период проведённых инвентаризаций нет." />
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Документ</th>
                <th>Дата</th>
                <th>Склад</th>
                <th>Вид</th>
                <th className="r">Позиций</th>
                <th className="r">С расхождением</th>
                <th className="r">Излишки</th>
                <th className="r">Недостачи</th>
              </tr>
            </thead>
            <tbody>
              {d.rows.map((r) => (
                <tr key={r.id}>
                  <td>
                    <Link className="row-link num" href={`/b/${brand}/docs/inventories/${r.id}`}>
                      {r.number}
                    </Link>
                  </td>
                  <td className="num muted">{fmtDateTime(r.date)}</td>
                  <td>{r.location}</td>
                  <td className="muted">{r.mode}</td>
                  <td className="r num">{r.lines}</td>
                  <td className="r num">{r.diff_lines}</td>
                  <td className={`r num${Number(r.surplus) ? " text-ok" : " faint"}`}>{Number(r.surplus) ? `+${fmtMoney(r.surplus)}` : "—"}</td>
                  <td className={`r num${Number(r.shortage) ? " text-danger" : " faint"}`}>{Number(r.shortage) ? `−${fmtMoney(r.shortage)}` : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
