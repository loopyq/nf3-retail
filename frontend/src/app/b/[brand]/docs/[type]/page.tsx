import { Plus } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import AutoSubmit from "@/components/AutoSubmit";
import DocStamp from "@/components/DocStamp";
import DocTabs from "@/components/DocTabs";
import Pager from "@/components/Pager";
import { DOCS, isDocKind } from "@/lib/docs";
import { fmtDateTime, fmtNumber } from "@/lib/format";
import { first, hrefWith, type SP } from "@/lib/query";
import { serverApi } from "@/lib/server-api";
import type { DocListRow, InventoryListRow, Location, Page, TransferListRow } from "@/lib/types";

const PAGE_SIZE = 50;

export async function generateMetadata({ params }: { params: Promise<{ type: string }> }) {
  const { type } = await params;
  return { title: isDocKind(type) ? DOCS[type].plural : "Документы" };
}

export default async function DocListPage({
  params,
  searchParams,
}: {
  params: Promise<{ brand: string; type: string }>;
  searchParams: Promise<SP>;
}) {
  const { brand, type } = await params;
  if (!isDocKind(type)) notFound();
  const cfg = DOCS[type];
  const sp = await searchParams;
  const path = `/b/${brand}/docs/${type}`;

  const q = new URLSearchParams({ page_size: String(PAGE_SIZE) });
  for (const k of ["status", "location", "date_from", "date_to", "search", "page"]) if (first(sp[k])) q.set(k, first(sp[k]));
  const [data, locations] = await Promise.all([
    serverApi<Page<DocListRow | TransferListRow | InventoryListRow>>(`/b/${brand}/${cfg.api}/?${q}`),
    serverApi<Location[]>(`/b/${brand}/locations/`),
  ]);
  const filtered = ["status", "location", "date_from", "date_to", "search"].some((k) => first(sp[k]));

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Документы</h1>
          <p>{cfg.hint}</p>
        </div>
        <Link className="btn btn-primary" href={`${path}/new`}>
          <Plus /> {cfg.createLabel}
        </Link>
      </div>
      <DocTabs brand={brand} active={type} />

      <form id="doc-filters" method="get" action={path} className="filter-bar">
        <AutoSubmit formId="doc-filters" />
        <input className="input" type="search" name="search" defaultValue={first(sp.search)} placeholder="Номер, комментарий или артикул" aria-label="Поиск" />
        <select className="select" name="status" defaultValue={first(sp.status)} aria-label="Статус">
          <option value="">Все статусы</option>
          {cfg.statuses.map((s) => (
            <option key={s.value} value={s.value}>
              {s.label}
            </option>
          ))}
        </select>
        <select className="select" name="location" defaultValue={first(sp.location)} aria-label="Склад">
          <option value="">Все склады и точки</option>
          {locations.map((l) => (
            <option key={l.id} value={l.id}>
              {l.name}
            </option>
          ))}
        </select>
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
          <Link className="btn btn-ghost" href={path}>
            Сбросить
          </Link>
        )}
      </form>

      {data.results.length === 0 ? (
        <div className="panel">
          <div className="empty">
            <h3>{filtered ? "Документов с такими условиями нет" : `${cfg.plural} ещё не создавались`}</h3>
            <p>{filtered ? "Измените условия отбора." : cfg.hint}</p>
            {!filtered && (
              <Link className="btn btn-primary" href={`${path}/new`}>
                <Plus /> {cfg.createLabel}
              </Link>
            )}
          </div>
        </div>
      ) : (
        <>
          <div className="table-wrap">
            {cfg.mode === "inventory" ? (
              <table className="table">
                <thead>
                  <tr>
                    <th>Номер</th>
                    <th>Дата</th>
                    <th>Склад</th>
                    <th>Вид</th>
                    <th className="r">Посчитано</th>
                    <th className="r">Излишки</th>
                    <th className="r">Недостачи</th>
                    <th>Автор</th>
                    <th>Статус</th>
                  </tr>
                </thead>
                <tbody>
                  {(data.results as InventoryListRow[]).map((d) => (
                    <tr key={d.id}>
                      <td>
                        <Link className="row-link num" href={`${path}/${d.id}`}>
                          {d.number}
                        </Link>
                      </td>
                      <td className="num muted">{fmtDateTime(d.date)}</td>
                      <td>{d.location_name}</td>
                      <td className="muted">{d.mode_display}</td>
                      <td className="r num">
                        {d.counted_count}
                        <span className="faint"> / {d.lines_count}</span>
                      </td>
                      <td className={`r num${Number(d.surplus) ? " text-ok" : " faint"}`}>{Number(d.surplus) ? `+${fmtNumber(d.surplus)}` : "—"}</td>
                      <td className={`r num${Number(d.shortage) ? " text-danger" : " faint"}`}>{Number(d.shortage) ? `−${fmtNumber(d.shortage)}` : "—"}</td>
                      <td className="muted">{d.author_name ?? "—"}</td>
                      <td>{d.status === "draft" ? <span className="stamp stamp-accent">Идёт подсчёт</span> : <DocStamp status={d.status} />}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : cfg.mode === "transfer" ? (
              <table className="table">
                <thead>
                  <tr>
                    <th>Номер</th>
                    <th>Маршрут</th>
                    <th className="r">Строк</th>
                    <th className="r">Отправлено</th>
                    <th className="r">Принято</th>
                    <th>Автор</th>
                    <th>Статус</th>
                  </tr>
                </thead>
                <tbody>
                  {(data.results as TransferListRow[]).map((d) => {
                    const diff = d.total_received !== null && Number(d.total_received) !== Number(d.total_quantity);
                    return (
                      <tr key={d.id}>
                        <td>
                          <Link className="row-link num" href={`${path}/${d.id}`}>
                            {d.number}
                          </Link>
                          <div className="cell-sub num">{fmtDateTime(d.date)}</div>
                        </td>
                        <td>
                          {d.source_name} <span className="faint">→</span> {d.destination_name}
                        </td>
                        <td className="r num">{d.lines_count}</td>
                        <td className="r num">{fmtNumber(d.total_quantity)}</td>
                        <td className={`r num${diff ? " text-danger" : ""}`}>
                          {d.total_received === null ? <span className="faint">—</span> : fmtNumber(d.total_received)}
                        </td>
                        <td className="muted">{d.author_name ?? "—"}</td>
                        <td>
                          <DocStamp status={d.status} />
                          {diff && <span className="stamp stamp-danger" style={{ marginLeft: 6 }}>Расхождение</span>}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            ) : (
            <table className="table">
              <thead>
                <tr>
                  <th>Номер</th>
                  <th>Дата</th>
                  <th>{cfg.locationLabel}</th>
                  {cfg.reasons && <th>Причина</th>}
                  <th className="r">Строк</th>
                  <th className="r">Количество</th>
                  <th>Автор</th>
                  <th>Статус</th>
                </tr>
              </thead>
              <tbody>
                {(data.results as DocListRow[]).map((d) => (
                  <tr key={d.id}>
                    <td>
                      <Link className="row-link num" href={`${path}/${d.id}`}>
                        {d.number}
                      </Link>
                    </td>
                    <td className="num muted">{fmtDateTime(d.date)}</td>
                    <td>{d.location_name}</td>
                    {cfg.reasons && <td className="muted">{d.reason_display}</td>}
                    <td className="r num">{d.lines_count}</td>
                    <td className="r num">{fmtNumber(d.total_quantity)}</td>
                    <td className="muted">{d.author_name ?? "—"}</td>
                    <td>
                      <DocStamp status={d.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            )}
          </div>
          <Pager page={Number(first(sp.page)) || 1} count={data.count} pageSize={PAGE_SIZE} href={(n) => hrefWith(path, sp, { page: String(n) })} />
        </>
      )}
    </>
  );
}
