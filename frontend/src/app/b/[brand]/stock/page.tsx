import Link from "next/link";
import ExportButton, { exportQuery } from "@/components/ExportButton";
import AutoSubmit from "@/components/AutoSubmit";
import Pager from "@/components/Pager";
import { flattenTree, fmtNumber } from "@/lib/format";
import { first, hrefWith, type SP } from "@/lib/query";
import { serverApi } from "@/lib/server-api";
import type { Category, StockMatrix } from "@/lib/types";
import CameraFind from "@/components/CameraFind";

export const metadata = { title: "Остатки" };

const PAGE_SIZE = 100;

export default async function StockPage({ params, searchParams }: { params: Promise<{ brand: string }>; searchParams: Promise<SP> }) {
  const { brand } = await params;
  const sp = await searchParams;
  const path = `/b/${brand}/stock`;
  const q = new URLSearchParams({ page_size: String(PAGE_SIZE) });
  for (const k of ["search", "category", "location", "only_low", "only_nonzero", "page"]) if (first(sp[k])) q.set(k, first(sp[k]));

  const [data, categories] = await Promise.all([
    serverApi<StockMatrix>(`/b/${brand}/stock/?${q}`),
    serverApi<Category[]>(`/b/${brand}/categories/`),
  ]);
  const tree = flattenTree(categories);
  const focusLoc = first(sp.location);
  const cols = focusLoc ? data.locations.filter((l) => String(l.id) === focusLoc) : data.locations;
  const filtered = ["search", "category", "location", "only_low", "only_nonzero"].some((k) => first(sp[k]));

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Остатки</h1>
          <p>Количество каждого товара на складах и точках. Красным — меньше минимального остатка.</p>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <ExportButton href={`/api/b/${brand}/export/stock/${exportQuery(sp)}`} />
          <Link className="btn" href={`/b/${brand}/replenish${focusLoc ? `?destination=${focusLoc}` : ""}`}>
            Пополнить точку
          </Link>
          <Link className="btn" href={`/b/${brand}/docs/receipts/new`}>
            Оприходовать товар
          </Link>
        </div>
      </div>

      <form id="stock-filters" method="get" action={path} className="filter-bar">
        <AutoSubmit formId="stock-filters" />
        <span className="cam-field">
          <input className="input" type="search" name="search" defaultValue={first(sp.search)} placeholder="Наименование, артикул или штрихкод" aria-label="Поиск" />
          <CameraFind brand={brand} />
        </span>
        <select className="select" name="category" defaultValue={first(sp.category)} aria-label="Категория">
          <option value="">Все категории</option>
          {tree.map((c) => (
            <option key={c.id} value={c.id}>
              {"  ".repeat(c.depth)}
              {c.name}
            </option>
          ))}
        </select>
        <select className="select" name="location" defaultValue={focusLoc} aria-label="Склад">
          <option value="">Все склады и точки</option>
          {data.locations.map((l) => (
            <option key={l.id} value={l.id}>
              {l.name}
            </option>
          ))}
        </select>
        <label className="check">
          <input type="checkbox" name="only_low" value="true" defaultChecked={first(sp.only_low) === "true"} />
          Ниже минимума
        </label>
        <label className="check">
          <input type="checkbox" name="only_nonzero" value="true" defaultChecked={first(sp.only_nonzero) === "true"} />
          Только в наличии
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

      {data.locations.length === 0 ? (
        <div className="panel">
          <div className="empty">
            <h3>Нет активных складов</h3>
            <p>Остатки ведутся по складам и точкам — их добавляет администратор бренда.</p>
          </div>
        </div>
      ) : data.results.length === 0 ? (
        <div className="panel">
          <div className="empty">
            <h3>{filtered ? "Под условия ничего не подходит" : "Товаров пока нет"}</h3>
            <p>{filtered ? "Измените условия отбора." : "Добавьте товары в каталог и оприходуйте их на склад."}</p>
          </div>
        </div>
      ) : (
        <>
          <div className="table-wrap stock-wrap">
            <table className="table stock-table">
              <thead>
                <tr>
                  <th className="sticky-col">Товар</th>
                  {cols.map((l) => (
                    <th key={l.id} className="r" title={l.name}>
                      <span className="loc-head">
                        <span className="num">{l.code}</span>
                        <span className="loc-name">{l.name}</span>
                      </span>
                    </th>
                  ))}
                  {!focusLoc && <th className="r">Всего</th>}
                </tr>
              </thead>
              <tbody>
                {data.results.map((r) => (
                  <tr key={r.id}>
                    <td className="sticky-col">
                      <Link href={`/b/${brand}/products/${r.id}`} className="row-link">
                        {r.name}
                      </Link>
                      <div className="faint" style={{ fontSize: 12.5 }}>
                        <span className="num">{r.sku}</span> · {r.category_name}
                      </div>
                    </td>
                    {cols.map((l) => {
                      const c = r.stocks[String(l.id)];
                      const qn = Number(c?.quantity ?? 0);
                      return (
                        <td key={l.id} className={`r num cell${c?.low ? " cell-low" : ""}${qn === 0 ? " cell-zero" : ""}`}>
                          {fmtNumber(qn)}
                          {c?.in_transit && <span className="cell-transit">+{fmtNumber(c.in_transit)} в пути</span>}
                          {c && Number(c.min_quantity) > 0 && <span className="cell-min">мин {fmtNumber(c.min_quantity)}</span>}
                        </td>
                      );
                    })}
                    {!focusLoc && (
                      <td className="r num" style={{ fontWeight: 600 }}>
                        {fmtNumber(r.total)} <span className="faint" style={{ fontWeight: 400 }}>{r.unit_display}</span>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pager page={Number(first(sp.page)) || 1} count={data.count} pageSize={PAGE_SIZE} href={(n) => hrefWith(path, sp, { page: String(n) })} />
        </>
      )}
    </>
  );
}
