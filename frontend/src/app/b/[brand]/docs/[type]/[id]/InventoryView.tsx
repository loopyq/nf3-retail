import Link from "next/link";
import DocStamp from "@/components/DocStamp";
import ExportButton from "@/components/ExportButton";
import InventoryCounter from "@/components/InventoryCounter";
import { fmtDateTime, fmtMoney, fmtNumber } from "@/lib/format";
import type { BrandRef, InventoryDoc, Me } from "@/lib/types";
import UnpostButton from "./UnpostButton";

export default function InventoryView({ brand, b, me, doc }: { brand: string; b: BrandRef; me: Me; doc: InventoryDoc }) {
  const isAdmin = b.role === "admin";
  const s = doc.summary;
  const diffLines = doc.lines.filter((l) => l.difference !== null && Number(l.difference) !== 0);
  // Непосчитанные строки частичной инвентаризации ничего не изменили — прячем под спойлер
  const uncounted = doc.lines.filter((l) => l.quantity_counted === null);
  const shown = [...diffLines, ...doc.lines.filter((l) => l.quantity_counted !== null && !diffLines.includes(l))];

  return (
    <>
      <nav className="crumbs" aria-label="Путь">
        <Link href={`/b/${brand}/docs/inventories`}>Инвентаризации</Link>
        <span aria-hidden>/</span>
        <span className="num">{doc.number}</span>
      </nav>

      <header className="tag doc-tag">
        <div className="tag-main">
          <div className="tag-sku">
            <span className="label">Инвентаризация · {doc.mode_display.toLowerCase()}</span>
            <span className="num">{doc.number}</span>
          </div>
          <h1>{doc.location_name}</h1>
          <div className="tag-meta">
            <span className="num">{fmtDateTime(doc.date)}</span>
            <span>
              <span className="faint">Автор </span>
              {doc.author_name ?? "—"}
            </span>
            {doc.status === "draft" ? <span className="stamp stamp-accent">Идёт подсчёт</span> : <DocStamp status={doc.status} />}
          </div>
          {doc.comment && <p className="muted" style={{ margin: "8px 0 0", fontSize: 14 }}>{doc.comment}</p>}
        </div>
        <div className="tag-actions">
          <ExportButton href={`/api/b/${brand}/export/doc/inventories/${doc.id}/`} />
          {doc.status === "draft" && (
            <Link className="btn" href={`/b/${brand}/import?kind=inventory&inventory=${doc.id}`}>
              Факт из Excel
            </Link>
          )}
        </div>
      </header>

      {doc.status === "draft" ? (
        <InventoryCounter brand={brand} doc={doc} canDelete={isAdmin || doc.author_name === me.full_name} />
      ) : (
        <>
          <div className="doc-posted-bar">
            <span className="muted">
              Проведена {fmtDateTime(doc.posted_at)}
              {doc.posted_by_name && `, ${doc.posted_by_name}`}. Остатки склада выровнены по факту.
            </span>
            {isAdmin && <UnpostButton brand={brand} api="inventories" id={doc.id} number={doc.number} />}
          </div>

          <div className="kv" style={{ marginBottom: 16 }}>
            <div>
              <div className="label">Позиций в ведомости</div>
              <div className="value">{s.lines}</div>
            </div>
            <div>
              <div className="label">С расхождением</div>
              <div className="value">{diffLines.length}</div>
            </div>
            <div>
              <div className="label">Излишки</div>
              <div className="value text-ok">+{fmtMoney(s.surplus_sum)}</div>
              <div className="faint num" style={{ fontSize: 13 }}>{fmtNumber(s.surplus)} ед.</div>
            </div>
            <div>
              <div className="label">Недостачи</div>
              <div className="value text-danger">−{fmtMoney(s.shortage_sum)}</div>
              <div className="faint num" style={{ fontSize: 13 }}>{fmtNumber(s.shortage)} ед.</div>
            </div>
          </div>

          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Артикул</th>
                  <th>Наименование</th>
                  <th className="r">Учёт</th>
                  <th className="r">Факт</th>
                  <th className="r">Разница</th>
                  <th className="r">Сумма</th>
                  <th>Ед.</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((l) => {
                  const d = Number(l.difference ?? 0);
                  return (
                    <tr key={l.product} className={l.quantity_counted === null ? "row-off" : undefined}>
                      <td className="num">
                        <Link className="row-link" href={`/b/${brand}/products/${l.product}`}>
                          {l.sku}
                        </Link>
                      </td>
                      <td>
                        {l.name}
                        {l.auto_added && <span className="faint"> · не посчитан, обнулён</span>}
                      </td>
                      <td className="r num">{l.quantity_book_posted === null ? "—" : fmtNumber(l.quantity_book_posted)}</td>
                      <td className="r num">{l.quantity_counted === null ? <span className="faint">не считали</span> : fmtNumber(l.quantity_counted)}</td>
                      <td className={`r num${d > 0 ? " text-ok" : d < 0 ? " text-danger" : " faint"}`}>{d ? `${d > 0 ? "+" : "−"}${fmtNumber(Math.abs(d))}` : "—"}</td>
                      <td className={`r num${d > 0 ? " text-ok" : d < 0 ? " text-danger" : " faint"}`}>{d ? fmtMoney(d * Number(l.price)) : "—"}</td>
                      <td className="muted">{l.unit_display}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {uncounted.length > 0 && (
            <details className="filters-box" style={{ marginTop: 12 }}>
              <summary className="label">Не посчитаны и не изменились: {uncounted.length} поз.</summary>
              <ul className="plain-list">
                {uncounted.map((l) => (
                  <li key={l.product}>
                    <span className="num">{l.sku}</span> {l.name}
                  </li>
                ))}
              </ul>
            </details>
          )}
          <p className="faint" style={{ fontSize: 13, marginTop: 8 }}>
            Суммы — в ценах продажи. Сначала показаны позиции с расхождениями.
          </p>
        </>
      )}
    </>
  );
}
