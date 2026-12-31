import Link from "next/link";
import DocStamp from "@/components/DocStamp";
import ExportButton from "@/components/ExportButton";
import { fmtDateTime, fmtMoney, fmtNumber } from "@/lib/format";
import { getBrand, serverApi } from "@/lib/server-api";
import type { Sale } from "@/lib/types";
import SaleActions from "./SaleActions";

export async function generateMetadata({ params }: { params: Promise<{ brand: string; id: string }> }) {
  const { brand, id } = await params;
  const s = await serverApi<Sale>(`/b/${brand}/sales/${id}/`);
  return { title: `Продажа ${s.number}` };
}

export default async function SalePage({ params }: { params: Promise<{ brand: string; id: string }> }) {
  const { brand, id } = await params;
  const [b, sale] = await Promise.all([getBrand(brand), serverApi<Sale>(`/b/${brand}/sales/${id}/`)]);
  const returned = sale.returns.filter((r) => r.status === "posted").reduce((s, r) => s + Number(r.total), 0);
  const canReturn = sale.status === "posted" && sale.lines.some((l) => Number(l.quantity) > Number(l.returned));

  return (
    <>
      <nav className="crumbs" aria-label="Путь">
        <Link href={`/b/${brand}/sales`}>Продажи</Link>
        <span aria-hidden>/</span>
        <span className="num">{sale.number}</span>
      </nav>

      <header className="tag doc-tag">
        <div className="tag-main">
          <div className="tag-sku">
            <span className="label">Продажа</span>
            <span className="num">{sale.number}</span>
          </div>
          <h1>{sale.location_name}</h1>
          <div className="tag-meta">
            <span className="num">{fmtDateTime(sale.date)}</span>
            <span>
              <span className="faint">Продавец </span>
              {sale.author_name ?? "—"}
            </span>
            <span>{sale.payment_method_display}</span>
            {sale.status === "draft" ? <span className="stamp stamp-draft">Отменена</span> : <DocStamp status={sale.status} />}
          </div>
          {sale.payments.length > 1 && (
            <div className="tag-meta">
              {sale.payments.map((x) => (
                <span key={x.method}>
                  <span className="faint">{x.method_display} </span>
                  <span className="num">{fmtMoney(x.amount)}</span>
                </span>
              ))}
            </div>
          )}
          {Number(sale.discount_total) > 0 && (
            <p className="note-line">
              <span className="label">Скидка {fmtMoney(sale.discount_total)}</span> {sale.discount_reason || "без причины"}
            </p>
          )}
          {sale.comment && (
            <p className="note-line">
              <span className="label">Комментарий</span> {sale.comment}
            </p>
          )}
        </div>
        <div className="tag-price">
          <span className="label">Итого</span>
          <span className="num">{fmtMoney(sale.total)}</span>
          {returned > 0 && <span className="text-danger" style={{ fontSize: 13 }}>возвращено {fmtMoney(returned)}</span>}
        </div>
      </header>

      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th style={{ width: 40 }}>№</th>
              <th>Артикул</th>
              <th>Наименование</th>
              <th className="r">Количество</th>
              <th className="r">Цена</th>
              <th className="r">Скидка</th>
              <th className="r">Сумма</th>
              <th className="r">Возвращено</th>
            </tr>
          </thead>
          <tbody>
            {sale.lines.map((l, i) => (
              <tr key={l.product}>
                <td className="num faint">{i + 1}</td>
                <td className="num">
                  <Link className="row-link" href={`/b/${brand}/products/${l.product}`}>
                    {l.sku}
                  </Link>
                </td>
                <td>{l.name}</td>
                <td className="r num">
                  {fmtNumber(l.quantity)} <span className="faint">{l.unit_display}</span>
                </td>
                <td className="r num muted">{fmtMoney(l.price)}</td>
                <td className="r num muted">
                  {Number(l.discount) + Number(l.order_discount) ? fmtMoney(Number(l.discount) + Number(l.order_discount)) : "—"}
                </td>
                <td className="r num">{fmtMoney(l.amount)}</td>
                <td className={`r num${Number(l.returned) ? " text-danger" : " faint"}`}>{Number(l.returned) ? fmtNumber(l.returned) : "—"}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td colSpan={5} className="label">
                Итого{Number(sale.order_discount) > 0 && ` · скидка на чек ${fmtMoney(sale.order_discount)} разнесена по строкам`}
              </td>
              <td className="r num">{Number(sale.discount_total) ? fmtMoney(sale.discount_total) : "—"}</td>
              <td className="r num" style={{ fontWeight: 600 }}>
                {fmtMoney(sale.total)}
              </td>
              <td />
            </tr>
          </tfoot>
        </table>
      </div>

      {sale.returns.length > 0 && (
        <section className="panel" style={{ marginTop: 20 }}>
          <div className="panel-head">
            <h2>Возвраты по чеку</h2>
          </div>
          <table className="table">
            <tbody>
              {sale.returns.map((r) => (
                <tr key={r.id} className={r.status === "draft" ? "row-off" : undefined}>
                  <td>
                    <Link className="row-link num" href={`/b/${brand}/sales/returns/${r.id}`}>
                      {r.number}
                    </Link>
                  </td>
                  <td className="num muted">{fmtDateTime(r.date)}</td>
                  <td className="muted">{r.reason_display}</td>
                  <td className="muted">{r.author_name}</td>
                  <td className="r num text-danger">−{fmtMoney(r.total)}</td>
                  <td>{r.status === "draft" ? <span className="stamp stamp-draft">Отменён</span> : <DocStamp status={r.status} />}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      <div style={{ marginTop: 12 }}>
        <ExportButton small href={`/api/b/${brand}/export/doc/sales/${sale.id}/`} label="Чек в Excel" />
      </div>
      <SaleActions brand={brand} sale={sale} canReturn={canReturn} isAdmin={b.role === "admin"} />
    </>
  );
}
