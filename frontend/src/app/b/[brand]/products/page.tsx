import { ArrowDown, ArrowUp, Plus, Search } from "lucide-react";
import Link from "next/link";
import ExportButton, { exportQuery } from "@/components/ExportButton";
import AutoSubmit from "@/components/AutoSubmit";
import CameraFind from "@/components/CameraFind";
import Pager from "@/components/Pager";
import { flattenTree, fmtMoney, fmtNumber } from "@/lib/format";
import { all, first, hrefWith, toApiQuery, type SP } from "@/lib/query";
import { serverApi } from "@/lib/server-api";
import type { Category, Facet, Page, ProductRow } from "@/lib/types";

export const metadata = { title: "Товары" };

const PAGE_SIZE = 50;

function SortHead({ label, field, sp, path, className }: { label: string; field: string; sp: SP; path: string; className?: string }) {
  const cur = first(sp.ordering);
  const active = cur === field || cur === `-${field}`;
  const next = cur === field ? `-${field}` : field;
  return (
    <th className={className} aria-sort={active ? (cur.startsWith("-") ? "descending" : "ascending") : undefined}>
      <Link href={hrefWith(path, sp, { ordering: next })} className="sort-link">
        {label}
        {active && (cur.startsWith("-") ? <ArrowDown size={13} /> : <ArrowUp size={13} />)}
      </Link>
    </th>
  );
}

export default async function ProductsPage({
  params,
  searchParams,
}: {
  params: Promise<{ brand: string }>;
  searchParams: Promise<SP>;
}) {
  const { brand } = await params;
  const sp = await searchParams;
  const path = `/b/${brand}/products`;
  const category = first(sp.category);
  const q = toApiQuery(sp);
  q.set("page_size", String(PAGE_SIZE));

  const facetQ = new URLSearchParams();
  for (const k of ["category", "search", "price_min", "price_max", "is_active"]) if (first(sp[k])) facetQ.set(k, first(sp[k]));

  const [data, categories, facets] = await Promise.all([
    serverApi<Page<ProductRow>>(`/b/${brand}/products/?${q}`),
    serverApi<Category[]>(`/b/${brand}/categories/`),
    category ? serverApi<Facet[]>(`/b/${brand}/products/facets/?${facetQ}`) : Promise.resolve([] as Facet[]),
  ]);
  const tree = flattenTree(categories);
  const page = Number(first(sp.page)) || 1;
  const hasFilters = Object.keys(sp).some((k) => k.startsWith("a.") || ["price_min", "price_max", "is_active"].includes(k));
  const search = first(sp.search);

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Товары</h1>
          <p>
            {search ? (
              <>
                По запросу «{search}» найдено <span className="num">{data.count}</span>
              </>
            ) : (
              <>
                Всего в выборке <span className="num">{data.count}</span>
              </>
            )}
          </p>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <ExportButton href={`/api/b/${brand}/export/products/${exportQuery(sp)}`} />
          {categories.length > 0 && (
            <Link className="btn btn-primary" href={`${path}/new${category ? `?category=${category}` : ""}`}>
              <Plus /> Добавить товар
            </Link>
          )}
        </div>
      </div>

      <form id="catalog-filters" method="get" action={path} className="catalog">
        <AutoSubmit formId="catalog-filters" />
        {category && <input type="hidden" name="category" value={category} />}
        {first(sp.ordering) && <input type="hidden" name="ordering" value={first(sp.ordering)} />}

        <aside className="filters">
          <details open className="filters-box">
            <summary className="label">Категории</summary>
            <ul className="cat-tree">
              <li>
                <Link href={hrefWith(path, sp, { category: null }, { dropAttrs: true })} aria-current={!category ? "true" : undefined}>
                  Все товары
                </Link>
              </li>
              {tree.map((c) => (
                <li key={c.id} style={{ paddingLeft: c.depth * 14 }}>
                  <Link
                    href={hrefWith(path, sp, { category: String(c.id) }, { dropAttrs: true })}
                    aria-current={category === String(c.id) ? "true" : undefined}
                  >
                    {c.name}
                  </Link>
                </li>
              ))}
            </ul>
          </details>

          <details open className="filters-box">
            <summary className="label">Параметры</summary>
            <div className="filter-group">
              <div className="filter-title">Цена</div>
              <div className="range">
                <input className="input num" name="price_min" inputMode="decimal" placeholder="от" defaultValue={first(sp.price_min)} aria-label="Цена от" />
                <input className="input num" name="price_max" inputMode="decimal" placeholder="до" defaultValue={first(sp.price_max)} aria-label="Цена до" />
              </div>
            </div>

            {facets.map((f) => (
              <div className="filter-group" key={f.code}>
                <div className="filter-title">
                  {f.name}
                  {f.unit && <span className="faint">, {f.unit}</span>}
                </div>
                {f.type === "number" && (
                  <div className="range">
                    <input
                      className="input num"
                      name={`a.${f.code}__gte`}
                      inputMode="decimal"
                      placeholder={`от ${fmtNumber(f.min!)}`}
                      defaultValue={first(sp[`a.${f.code}__gte`])}
                      aria-label={`${f.name} от`}
                    />
                    <input
                      className="input num"
                      name={`a.${f.code}__lte`}
                      inputMode="decimal"
                      placeholder={`до ${fmtNumber(f.max!)}`}
                      defaultValue={first(sp[`a.${f.code}__lte`])}
                      aria-label={`${f.name} до`}
                    />
                  </div>
                )}
                {f.type === "choice" &&
                  f.values!.map((v) => (
                    <label className="check facet" key={v.value}>
                      <input type="checkbox" name={`a.${f.code}`} value={v.value} defaultChecked={all(sp[`a.${f.code}`]).includes(v.value)} />
                      <span>{v.value}</span>
                      <span className="num faint">{v.count}</span>
                    </label>
                  ))}
                {f.type === "bool" && (
                  <select className="select" name={`a.${f.code}`} defaultValue={first(sp[`a.${f.code}`])} aria-label={f.name}>
                    <option value="">не важно</option>
                    <option value="true">да</option>
                    <option value="false">нет</option>
                  </select>
                )}
              </div>
            ))}

            <div className="filter-group">
              <div className="filter-title">Состояние</div>
              <select className="select" name="is_active" defaultValue={first(sp.is_active)} aria-label="Состояние">
                <option value="">все</option>
                <option value="true">только активные</option>
                <option value="false">только отключённые</option>
              </select>
            </div>

            <div className="filter-actions">
              <button type="submit" className="btn btn-sm">
                Показать
              </button>
              {hasFilters && (
                <Link className="btn btn-ghost btn-sm" href={hrefWith(path, { category: sp.category, search: sp.search }, {})}>
                  Сбросить
                </Link>
              )}
            </div>
            {!category && tree.length > 0 && (
              <p className="faint" style={{ fontSize: 13, margin: "10px 0 0" }}>
                Фильтры по характеристикам появятся, когда выберете категорию.
              </p>
            )}
          </details>
        </aside>

        <div style={{ minWidth: 0 }}>
          <div className="toolbar">
            <label className="search">
              <Search aria-hidden />
              <input
                className="input"
                type="search"
                name="search"
                defaultValue={search}
                placeholder="Наименование, артикул или штрихкод"
                aria-label="Поиск товаров"
              />
              <CameraFind brand={brand} openProduct />
            </label>
            <button type="submit" className="btn">
              Найти
            </button>
          </div>

          {categories.length === 0 ? (
            <div className="panel">
              <div className="empty">
                <h3>Каталог пуст</h3>
                <p>Сначала администратор бренда создаёт категории — после этого сюда можно добавлять товары.</p>
              </div>
            </div>
          ) : data.results.length === 0 ? (
            <div className="panel">
              <div className="empty">
                <h3>{search || hasFilters ? "Ничего не нашлось" : "Товаров пока нет"}</h3>
                <p>
                  {search || hasFilters
                    ? "Уберите часть условий или проверьте написание запроса."
                    : "Добавьте первый товар — артикул, наименование, цену и характеристики."}
                </p>
                {!(search || hasFilters) && (
                  <Link className="btn btn-primary" href={`${path}/new${category ? `?category=${category}` : ""}`}>
                    <Plus /> Добавить товар
                  </Link>
                )}
              </div>
            </div>
          ) : (
            <>
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th style={{ width: 52 }} aria-label="Фото" />
                      <SortHead label="Артикул" field="sku" sp={sp} path={path} />
                      <SortHead label="Наименование" field="name" sp={sp} path={path} />
                      <th>Категория</th>
                      <SortHead label="Цена" field="price" sp={sp} path={path} className="r" />
                      <SortHead label="Остаток" field="stock_total" sp={sp} path={path} className="r" />
                      <th>Ед.</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.results.map((p) => (
                      <tr key={p.id} className={p.is_active ? undefined : "row-off"}>
                        <td style={{ paddingTop: 6, paddingBottom: 6 }}>
                          {p.thumb_url ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img className="thumb" src={p.thumb_url} alt="" loading="lazy" width={36} height={36} />
                          ) : (
                            <span className="thumb thumb-empty" aria-hidden />
                          )}
                        </td>
                        <td className="num">{p.sku}</td>
                        <td>
                          <Link href={`${path}/${p.id}`} className="row-link">
                            {p.name}
                          </Link>
                          {!p.is_active && <span className="stamp stamp-draft" style={{ marginLeft: 8 }}>Отключён</span>}
                        </td>
                        <td className="muted">{p.category_name}</td>
                        <td className="r num">{fmtMoney(p.price)}</td>
                        <td className={`r num${Number(p.stock_total ?? 0) === 0 ? " faint" : ""}`}>{fmtNumber(p.stock_total ?? 0)}</td>
                        <td className="muted">{p.unit_display}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <Pager page={page} count={data.count} pageSize={PAGE_SIZE} href={(n) => hrefWith(path, sp, { page: String(n) })} />
            </>
          )}
        </div>
      </form>
    </>
  );
}
