import { Pencil } from "lucide-react";
import Link from "next/link";
import { fmtAttr, fmtDateTime, fmtMoney, fmtNumber } from "@/lib/format";
import { getBrand, serverApi } from "@/lib/server-api";
import type { HistoryEntry, Page, Product, ProductStock as StockRow, SchemaItem, StockMoveRow } from "@/lib/types";
import DeleteProduct from "./DeleteProduct";
import ProductMedia from "./ProductMedia";
import ProductStock from "./ProductStock";

export async function generateMetadata({ params }: { params: Promise<{ brand: string; id: string }> }) {
  const { brand, id } = await params;
  const p = await serverApi<Product>(`/b/${brand}/products/${id}/`);
  return { title: `${p.sku} ${p.name}` };
}

export default async function ProductPage({ params }: { params: Promise<{ brand: string; id: string }> }) {
  const { brand: slug, id } = await params;
  const [brand, p] = await Promise.all([getBrand(slug), serverApi<Product>(`/b/${slug}/products/${id}/`)]);
  const [schema, history, stock, moves] = await Promise.all([
    serverApi<SchemaItem[]>(`/b/${slug}/categories/${p.category}/schema/`),
    serverApi<HistoryEntry[]>(`/b/${slug}/products/${id}/history/`),
    serverApi<StockRow[]>(`/b/${slug}/products/${id}/stock/`),
    serverApi<Page<StockMoveRow>>(`/b/${slug}/stock/moves/?product=${id}&page_size=15`),
  ]);
  const base = `/b/${slug}/products`;

  return (
    <>
      <nav className="crumbs" aria-label="Путь">
        <Link href={base}>Товары</Link>
        <span aria-hidden>/</span>
        <Link href={`${base}?category=${p.category}`}>{p.category_path}</Link>
      </nav>

      <header className="tag">
        <div className="tag-main">
          <div className="tag-sku">
            <span className="label">Артикул</span>
            <span className="num">{p.sku}</span>
          </div>
          <h1>{p.name}</h1>
          <div className="tag-meta">
            {p.barcode && (
              <span>
                <span className="faint">Штрихкод </span>
                <span className="num">{p.barcode}</span>
              </span>
            )}
            <span>
              <span className="faint">Ед. </span>
              {p.unit_display}
            </span>
            {p.slug && (
              <span>
                <span className="faint">Адрес </span>
                <span className="num">{p.slug}</span>
              </span>
            )}
            {p.is_active ? <span className="stamp stamp-ok">Активен</span> : <span className="stamp stamp-draft">Отключён</span>}
          </div>
        </div>
        <div className="tag-price">
          <span className="label">Цена</span>
          <span className="num">{fmtMoney(p.price)}</span>
          <span className="faint">₽ за {p.unit_display}</span>
        </div>
        <div className="tag-actions">
          <Link className="btn" href={`${base}/${p.id}/edit`}>
            <Pencil /> Изменить
          </Link>
          {brand.role === "admin" && <DeleteProduct brand={slug} id={p.id} name={p.name} />}
        </div>
      </header>

      <div className="product-grid">
        <section className="panel">
          <div className="panel-head">
            <h2>Характеристики</h2>
          </div>
          {schema.length === 0 ? (
            <p className="muted" style={{ padding: 16, margin: 0, fontSize: 14 }}>
              У категории «{p.category_name}» нет характеристик.
            </p>
          ) : (
            <dl className="specs">
              {schema.map((s) => (
                <div key={s.code}>
                  <dt>{s.name}</dt>
                  <dd className={s.type === "number" ? "num" : undefined}>{fmtAttr(p.attributes[s.code], s.type, s.unit)}</dd>
                </div>
              ))}
            </dl>
          )}
          {p.description && (
            <div style={{ padding: "0 16px 16px" }}>
              <div className="label" style={{ marginBottom: 6 }}>
                Описание
              </div>
              <p style={{ margin: 0, whiteSpace: "pre-wrap" }}>{p.description}</p>
            </div>
          )}
        </section>

        <ProductMedia brand={slug} productId={p.id} images={p.images} files={p.files} />
      </div>

      <div className="product-grid" style={{ marginTop: 20 }}>
        <ProductStock brand={slug} productId={p.id} rows={stock} unit={p.unit_display} />
        <section className="panel">
          <div className="panel-head">
            <h2>Движения</h2>
            {moves.count > 15 && <span className="faint" style={{ fontSize: 13 }}>последние 15 из {moves.count}</span>}
          </div>
          {moves.results.length === 0 ? (
            <p className="muted" style={{ padding: 16, margin: 0 }}>
              Движений пока не было. Товар появится на складе после проведения оприходования.
            </p>
          ) : (
            <table className="table">
              <tbody>
                {moves.results.map((m) => (
                  <tr key={m.id}>
                    <td className="num muted" style={{ whiteSpace: "nowrap" }}>
                      {fmtDateTime(m.moved_at)}
                    </td>
                    <td>
                      {m.doc_path ? (
                        <Link className="row-link" href={`/b/${slug}/${m.doc_path}/${m.doc_id}`}>
                          {m.doc_title} <span className="num">{m.doc_number}</span>
                        </Link>
                      ) : (
                        <span>
                          {m.doc_title} <span className="num">{m.doc_number}</span>
                        </span>
                      )}
                      <div className="faint" style={{ fontSize: 12.5 }}>
                        {m.location_name}
                      </div>
                    </td>
                    <td className={`r num ${Number(m.quantity) < 0 ? "text-danger" : "text-ok"}`}>
                      {Number(m.quantity) > 0 ? "+" : "−"}
                      {fmtNumber(Math.abs(Number(m.quantity)))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      </div>

      <section className="panel" style={{ marginTop: 20 }}>
        <div className="panel-head">
          <h2>История изменений</h2>
          <span className="faint" style={{ fontSize: 13 }}>
            Создан {fmtDateTime(p.created_at)}
            {p.created_by_name && `, ${p.created_by_name}`}
          </span>
        </div>
        {history.length === 0 ? (
          <p className="muted" style={{ padding: 16, margin: 0 }}>
            Изменений не было.
          </p>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Когда</th>
                <th>Кто</th>
                <th>Что изменилось</th>
              </tr>
            </thead>
            <tbody>
              {history.map((h, i) => (
                <tr key={i}>
                  <td className="num muted" style={{ whiteSpace: "nowrap" }}>
                    {fmtDateTime(h.date)}
                  </td>
                  <td>{h.user ?? <span className="faint">система</span>}</td>
                  <td>
                    {h.type === "created"
                      ? "Товар создан"
                      : h.changes.map((c) => (
                          <div key={c.field}>
                            {c.label}
                            {c.old !== null || c.new !== null ? (
                              <>
                                : <span className="faint">{c.field === "price" && c.old ? fmtMoney(c.old) : (c.old ?? "—")}</span> →{" "}
                                <span className={c.field === "price" ? "num" : undefined}>{c.field === "price" && c.new ? fmtMoney(c.new) : (c.new ?? "—")}</span>
                              </>
                            ) : (
                              <span className="faint"> — изменено</span>
                            )}
                          </div>
                        ))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </>
  );
}
