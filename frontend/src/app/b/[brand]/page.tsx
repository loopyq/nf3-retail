import { ArrowRightLeft, ShoppingCart } from "lucide-react";
import Link from "next/link";
import BarSeries from "@/components/charts/BarSeries";
import { fmtDateTime, fmtMoney, fmtNumber } from "@/lib/format";
import { delta, shortDate, type Summary } from "@/lib/reports";
import { getBrand, serverApi } from "@/lib/server-api";
import type { Location } from "@/lib/types";

export const metadata = { title: "Сводка" };

function Delta({ cur, prev, label }: { cur: string; prev: string; label: string }) {
  const d = delta(cur, prev);
  if (d === null) return <span className="faint">{label}: нет данных</span>;
  const sign = d > 0 ? "+" : d < 0 ? "−" : "";
  return (
    <span className={d > 0 ? "text-ok" : d < 0 ? "text-danger" : "faint"}>
      {sign}
      {Math.abs(d).toLocaleString("ru-RU", { maximumFractionDigits: 1 })}% <span className="faint">{label}</span>
    </span>
  );
}

const STATUS: Record<string, string> = { draft: "черновик", posted: "проведён", shipped: "в пути", received: "принят" };

export default async function Dashboard({ params }: { params: Promise<{ brand: string }> }) {
  const { brand: slug } = await params;
  const [brand, locations, d] = await Promise.all([
    getBrand(slug),
    serverApi<Location[]>(`/b/${slug}/locations/?is_active=true`),
    serverApi<Summary>(`/b/${slug}/reports/summary/`),
  ]);
  const base = `/b/${slug}`;

  if (locations.length === 0) {
    return (
      <>
        <div className="page-head">
          <h1>{brand.name}</h1>
        </div>
        <div className="panel">
          <div className="empty">
            <h3>Складов и точек пока нет</h3>
            {brand.role === "admin" ? (
              <>
                <p>Остатки, перемещения и продажи ведутся по складам и точкам. Начните с добавления первого.</p>
                <Link className="btn btn-primary" href={`${base}/admin/locations`}>
                  Добавить склад или точку
                </Link>
              </>
            ) : (
              <p>Их добавляет администратор бренда.</p>
            )}
          </div>
        </div>
      </>
    );
  }

  const t = d.today;
  return (
    <>
      <div className="page-head">
        <div>
          <h1>{brand.name}</h1>
          <p>Сводка по бренду на сегодня</p>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <Link className="btn" href={`${base}/reports`}>
            Все отчёты
          </Link>
          <Link className="btn btn-primary" href={`${base}/pos`}>
            <ShoppingCart /> Продажа
          </Link>
        </div>
      </div>

      <section className="dash-hero panel">
        <div className="dash-hero-main">
          <span className="label">Выручка сегодня, за вычетом возвратов</span>
          <div className="hero-figure">{fmtMoney(t.net)}</div>
          <div className="dash-hero-meta">
            <Delta cur={t.net} prev={d.yesterday.net} label="к вчера в это же время" />
            <span>
              Чеков <span className="num">{t.checks}</span>
            </span>
            <span>
              Средний чек <span className="num">{fmtMoney(t.avg)}</span>
            </span>
            {Number(t.returns) > 0 && (
              <span>
                Возвраты <span className="num">{fmtMoney(t.returns)}</span>
              </span>
            )}
          </div>
        </div>
        <div className="dash-periods">
          <div>
            <span className="label">7 дней</span>
            <div className="num dash-period-value">{fmtMoney(d.week.net)}</div>
            <Delta cur={d.week.net} prev={d.prev_week.net} label="к прошлым 7 дням" />
          </div>
          <div>
            <span className="label">30 дней</span>
            <div className="num dash-period-value">{fmtMoney(d.month.net)}</div>
            <Delta cur={d.month.net} prev={d.prev_month.net} label="к прошлым 30 дням" />
          </div>
        </div>
      </section>

      <section className="panel" style={{ marginTop: 16 }}>
        <div className="panel-head">
          <h2>Выручка по дням, 30 дней</h2>
          <Link className="faint" style={{ fontSize: 13 }} href={`${base}/reports/sales`}>
            Подробно →
          </Link>
        </div>
        <div className="panel-body">
          <BarSeries
            ariaLabel="Выручка по дням за 30 дней"
            data={d.daily.map((x) => ({ label: shortDate(x.date), value: Number(x.revenue), hint: `${shortDate(x.date)} · чеков ${x.checks}` }))}
          />
        </div>
      </section>

      <div className="dash-grid">
        <section className="panel">
          <div className="panel-head">
            <h2>Точки сегодня</h2>
          </div>
          {d.stores_today.length === 0 ? (
            <p className="muted" style={{ padding: 16, margin: 0 }}>
              Сегодня продаж ещё не было.
            </p>
          ) : (
            <table className="table">
              <tbody>
                {d.stores_today.map((s) => (
                  <tr key={s.location}>
                    <td>{s.location}</td>
                    <td className="r num muted">{s.checks} чек.</td>
                    <td className="r num">{fmtMoney(s.revenue)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>

        <section className="panel">
          <div className="panel-head">
            <h2>Лидеры продаж, 7 дней</h2>
          </div>
          {d.top_products.length === 0 ? (
            <p className="muted" style={{ padding: 16, margin: 0 }}>
              Продаж за неделю нет.
            </p>
          ) : (
            <table className="table">
              <tbody>
                {d.top_products.map((p) => (
                  <tr key={p.product}>
                    <td>
                      <Link className="row-link" href={`${base}/products/${p.product}`}>
                        {p.name}
                      </Link>
                      <div className="faint num" style={{ fontSize: 12 }}>
                        {p.sku}
                      </div>
                    </td>
                    <td className="r num muted">{fmtNumber(p.quantity)}</td>
                    <td className="r num">{fmtMoney(p.revenue)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>

        <section className="panel">
          <div className="panel-head">
            <h2>Заканчивается на точках</h2>
            <Link className="faint" style={{ fontSize: 13 }} href={`${base}/reports/low-stock`}>
              Все {d.low_stock.count} →
            </Link>
          </div>
          {d.low_stock.count === 0 ? (
            <p className="muted" style={{ padding: 16, margin: 0 }}>
              На точках всё не ниже минимальных остатков.
            </p>
          ) : (
            <>
              <div className="store-low">
                {d.low_stock.by_store.map((s) => (
                  <div key={s.location} className="store-low-row">
                    <span>
                      {s.location_name} <span className="faint">· ниже минимума {s.count} поз.</span>
                    </span>
                    <Link className="btn btn-sm" href={`${base}/replenish?destination=${s.location}`}>
                      <ArrowRightLeft /> Пополнить
                    </Link>
                  </div>
                ))}
              </div>
              <table className="table">
                <tbody>
                  {d.low_stock.items.map((x) => (
                    <tr key={`${x.product}-${x.location}`}>
                      <td>
                        <Link className="row-link" href={`${base}/products/${x.product}`}>
                          {x.name}
                        </Link>
                        <div className="faint" style={{ fontSize: 12 }}>
                          {x.location}
                        </div>
                      </td>
                      <td className="r num text-danger">{fmtNumber(x.quantity)}</td>
                      <td className="r num faint">мин {fmtNumber(x.min_quantity)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
        </section>

        <section className="panel">
          <div className="panel-head">
            <h2>Склад: нужно заказать</h2>
            <Link className="faint" style={{ fontSize: 13 }} href={`${base}/reports/purchase`}>
              Все {d.purchase.count} →
            </Link>
          </div>
          {d.purchase.count === 0 ? (
            <p className="muted" style={{ padding: 16, margin: 0 }}>
              Остатков сети хватает на 14 дней продаж и до минимумов точек.
            </p>
          ) : (
            <table className="table">
              <tbody>
                {d.purchase.items.map((x) => (
                  <tr key={x.product}>
                    <td>
                      <Link className="row-link" href={`${base}/products/${x.product}`}>
                        {x.name}
                      </Link>
                      <div className="cell-sub num">{x.sku}</div>
                    </td>
                    <td className={`r num${x.days_left !== null && x.days_left < 7 ? " text-danger" : " faint"}`}>
                      {x.days_left === null ? "" : `хватит на ${x.days_left} дн.`}
                    </td>
                    <td className="r num">
                      +{fmtNumber(x.order)} <span className="faint">{x.unit_display}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>

        <section className="panel">
          <div className="panel-head">
            <h2>Последние документы</h2>
            {d.in_transit.transfers > 0 && (
              <Link className="faint" style={{ fontSize: 13 }} href={`${base}/reports/in-transit`}>
                В пути: {d.in_transit.transfers} пер. →
              </Link>
            )}
          </div>
          {d.recent_docs.length === 0 ? (
            <p className="muted" style={{ padding: 16, margin: 0 }}>
              Документов пока нет.
            </p>
          ) : (
            <table className="table">
              <tbody>
                {d.recent_docs.map((x) => (
                  <tr key={`${x.path}-${x.id}`}>
                    <td>
                      <Link className="row-link" href={`${base}/${x.path}/${x.id}`}>
                        {x.title} <span className="num">{x.number}</span>
                      </Link>
                      <div className="faint" style={{ fontSize: 12 }}>
                        {x.author ?? "—"} · {STATUS[x.status] ?? x.status}
                      </div>
                    </td>
                    <td className="r num faint" style={{ whiteSpace: "nowrap" }}>
                      {fmtDateTime(x.updated_at)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      </div>
    </>
  );
}
