import { ShoppingCart } from "lucide-react";
import Link from "next/link";
import ExportButton, { exportQuery } from "@/components/ExportButton";
import AutoSubmit from "@/components/AutoSubmit";
import DocStamp from "@/components/DocStamp";
import Pager from "@/components/Pager";
import { fmtDateTime, fmtMoney } from "@/lib/format";
import { first, hrefWith, type SP } from "@/lib/query";
import { serverApi } from "@/lib/server-api";
import type { Location, Page, PaymentMethod, SaleReturn, SalesPage } from "@/lib/types";
import { PAYMENT_LABEL } from "@/lib/types";
import CameraFind from "@/components/CameraFind";

export const metadata = { title: "Продажи" };

const PAGE_SIZE = 50;
const KEYS = ["search", "location", "payment_method", "has_discount", "has_comment", "date_from", "date_to", "page"];

export default async function SalesJournal({ params, searchParams }: { params: Promise<{ brand: string }>; searchParams: Promise<SP> }) {
  const { brand } = await params;
  const sp = await searchParams;
  const tab = first(sp.tab) === "returns" ? "returns" : "sales";
  const path = `/b/${brand}/sales`;
  const q = new URLSearchParams({ page_size: String(PAGE_SIZE) });
  for (const k of KEYS) if (first(sp[k])) q.set(k, first(sp[k]));

  const [locations, sales, returns] = await Promise.all([
    serverApi<Location[]>(`/b/${brand}/locations/`),
    tab === "sales" ? serverApi<SalesPage>(`/b/${brand}/sales/?${q}`) : Promise.resolve(null),
    tab === "returns" ? serverApi<Page<SaleReturn>>(`/b/${brand}/returns/?${q}`) : Promise.resolve(null),
  ]);
  const stores = locations.filter((l) => l.kind === "store");
  const filtered = KEYS.slice(0, -1).some((k) => first(sp[k]));
  const s = sales?.summary;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Продажи</h1>
          <p>Журнал проведённых продаж и возвратов по точкам.</p>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          {tab === "sales" && <ExportButton href={`/api/b/${brand}/export/sales/${exportQuery(sp)}`} />}
          <Link className="btn btn-primary" href={`/b/${brand}/pos`}>
            <ShoppingCart /> Новая продажа
          </Link>
        </div>
      </div>

      <nav className="tabs doc-tabs" aria-label="Разделы">
        <Link className="tab" href={hrefWith(path, sp, { tab: null })} aria-current={tab === "sales" ? "page" : undefined}>
          Продажи
        </Link>
        <Link className="tab" href={hrefWith(path, sp, { tab: "returns" })} aria-current={tab === "returns" ? "page" : undefined}>
          Возвраты
        </Link>
      </nav>

      <form id="sales-filters" method="get" action={path} className="filter-bar">
        <AutoSubmit formId="sales-filters" />
        {tab === "returns" && <input type="hidden" name="tab" value="returns" />}
        <span className="cam-field">
          <input className="input" type="search" name="search" defaultValue={first(sp.search)} placeholder="Номер чека, артикул или штрихкод" aria-label="Поиск" />
          <CameraFind brand={brand} />
        </span>
        <select className="select" name="location" defaultValue={first(sp.location)} aria-label="Точка">
          <option value="">Все точки</option>
          {stores.map((l) => (
            <option key={l.id} value={l.id}>
              {l.name}
            </option>
          ))}
        </select>
        {tab === "sales" && (
          <select className="select" name="payment_method" defaultValue={first(sp.payment_method)} aria-label="Оплата">
            <option value="">Любая оплата</option>
            {(Object.keys(PAYMENT_LABEL) as PaymentMethod[]).map((m) => (
              <option key={m} value={m}>
                {PAYMENT_LABEL[m]}
              </option>
            ))}
            <option value="mixed">Смешанная</option>
          </select>
        )}
        {tab === "sales" && (
          <label className="check">
            <input type="checkbox" name="has_discount" value="true" defaultChecked={first(sp.has_discount) === "true"} />
            Со скидкой
          </label>
        )}
        <label className="check">
          <input type="checkbox" name="has_comment" value="true" defaultChecked={first(sp.has_comment) === "true"} />
          С комментарием
        </label>
        <label className="date-range">
          <span className="faint">с</span>
          <input className="input num" type="date" name="date_from" defaultValue={first(sp.date_from)} aria-label="Дата с" />
          <span className="faint">по</span>
          <input className="input num" type="date" name="date_to" defaultValue={first(sp.date_to)} aria-label="Дата по" />
        </label>
        <button className="btn" type="submit">
          Показать
        </button>
        {filtered && (
          <Link className="btn btn-ghost" href={tab === "returns" ? `${path}?tab=returns` : path}>
            Сбросить
          </Link>
        )}
      </form>

      {sales && s && (
        <>
          <div className="kv" style={{ marginBottom: 14 }}>
            <div>
              <div className="label">Чеков</div>
              <div className="value">{s.count}</div>
            </div>
            <div>
              <div className="label">Выручка</div>
              <div className="value">{fmtMoney(s.total)}</div>
            </div>
            <div>
              <div className="label">Средний чек</div>
              <div className="value">{fmtMoney(s.count ? Number(s.total) / s.count : 0)}</div>
            </div>
            <div>
              <div className="label">Со скидкой</div>
              <div className="value">{s.with_discount}</div>
              <div className="faint num" style={{ fontSize: 13 }}>
                скидки {fmtMoney(s.discount)}
              </div>
            </div>
            <div>
              <div className="label">Возвраты</div>
              <div className="value text-danger">{Number(s.returns) ? `−${fmtMoney(s.returns)}` : "—"}</div>
            </div>
            <div>
              <div className="label">По оплате</div>
              <div className="pay-split">
                {(Object.keys(PAYMENT_LABEL) as PaymentMethod[])
                  .filter((m) => s.by_payment[m])
                  .map((m) => (
                    <span key={m}>
                      {PAYMENT_LABEL[m]} <span className="num">{fmtMoney(s.by_payment[m]!)}</span>
                    </span>
                  ))}
                {Object.keys(s.by_payment).length === 0 && <span className="faint">—</span>}
              </div>
            </div>
          </div>

          {sales.results.length === 0 ? (
            <div className="panel">
              <div className="empty">
                <h3>{filtered ? "Продаж с такими условиями нет" : "Продаж пока нет"}</h3>
                <p>{filtered ? "Измените условия отбора." : "Продажи оформляются на экране продажи точки."}</p>
              </div>
            </div>
          ) : (
            <>
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Чек</th>
                      <th>Точка и продавец</th>
                      <th>Оплата</th>
                      <th className="r">Сумма</th>
                      <th>Статус</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sales.results.map((r) => (
                      <tr key={r.id} className={r.status === "draft" ? "row-off" : undefined}>
                        <td>
                          <Link className="row-link num" href={`${path}/${r.id}`}>
                            {r.number}
                          </Link>
                          <div className="cell-sub num">{fmtDateTime(r.date)}</div>
                          {Number(r.discount_total) > 0 && <div className="row-note">Скидка: {r.discount_reason || "—"}</div>}
                          {r.comment && <div className="row-note faint">{r.comment}</div>}
                        </td>
                        <td>
                          {r.location_name}
                          <div className="cell-sub">{r.author_name ?? "—"}</div>
                        </td>
                        <td className="muted">
                          {r.payment_method_display}
                          <div className="cell-sub">{r.lines_count} поз.</div>
                        </td>
                        <td className="r">
                          <span className="num" style={{ fontWeight: 600 }}>
                            {fmtMoney(r.total)}
                          </span>
                          {Number(r.discount_total) > 0 && <div className="cell-sub num">скидка {fmtMoney(r.discount_total)}</div>}
                          {Number(r.returned_total) > 0 && <div className="cell-sub num text-danger">возврат −{fmtMoney(r.returned_total)}</div>}
                        </td>
                        <td>{r.status === "draft" ? <span className="stamp stamp-draft">Отменена</span> : <DocStamp status={r.status} />}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <Pager page={Number(first(sp.page)) || 1} count={sales.count} pageSize={PAGE_SIZE} href={(n) => hrefWith(path, sp, { page: String(n) })} />
            </>
          )}
        </>
      )}

      {returns &&
        (returns.results.length === 0 ? (
          <div className="panel">
            <div className="empty">
              <h3>Возвратов нет</h3>
              <p>Возврат оформляется из карточки продажи.</p>
            </div>
          </div>
        ) : (
          <>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Возврат</th>
                    <th>По чеку</th>
                    <th>Точка</th>
                    <th>Причина</th>
                    <th>Деньги</th>
                    <th className="r">Сумма</th>
                    <th>Статус</th>
                  </tr>
                </thead>
                <tbody>
                  {returns.results.map((r) => (
                    <tr key={r.id} className={r.status === "draft" ? "row-off" : undefined}>
                      <td>
                        <Link className="row-link num" href={`${path}/returns/${r.id}`}>
                          {r.number}
                        </Link>
                        <div className="cell-sub num">{fmtDateTime(r.date)}</div>
                      </td>
                      <td>
                        <Link className="row-link num" href={`${path}/${r.sale}`}>
                          {r.sale_number}
                        </Link>
                      </td>
                      <td>{r.location_name}</td>
                      <td className="muted">{r.reason_display}</td>
                      <td className="muted">{r.payment_method_display}</td>
                      <td className="r num text-danger">−{fmtMoney(r.total)}</td>
                      <td>{r.status === "draft" ? <span className="stamp stamp-draft">Отменён</span> : <DocStamp status={r.status} />}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pager page={Number(first(sp.page)) || 1} count={returns.count} pageSize={PAGE_SIZE} href={(n) => hrefWith(path, sp, { page: String(n) })} />
          </>
        ))}
    </>
  );
}
