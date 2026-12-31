import Link from "next/link";
import DocStamp from "@/components/DocStamp";
import { fmtDateTime, fmtMoney, fmtNumber } from "@/lib/format";
import { getBrand, serverApi } from "@/lib/server-api";
import type { SaleReturn } from "@/lib/types";
import CancelReturn from "./CancelReturn";

export async function generateMetadata({ params }: { params: Promise<{ brand: string; id: string }> }) {
  const { brand, id } = await params;
  const r = await serverApi<SaleReturn>(`/b/${brand}/returns/${id}/`);
  return { title: `Возврат ${r.number}` };
}

export default async function ReturnPage({ params }: { params: Promise<{ brand: string; id: string }> }) {
  const { brand, id } = await params;
  const [b, r] = await Promise.all([getBrand(brand), serverApi<SaleReturn>(`/b/${brand}/returns/${id}/`)]);
  return (
    <>
      <nav className="crumbs" aria-label="Путь">
        <Link href={`/b/${brand}/sales?tab=returns`}>Возвраты</Link>
        <span aria-hidden>/</span>
        <span className="num">{r.number}</span>
      </nav>
      <header className="tag doc-tag">
        <div className="tag-main">
          <div className="tag-sku">
            <span className="label">Возврат по чеку</span>
            <Link className="num row-link" href={`/b/${brand}/sales/${r.sale}`}>
              {r.sale_number}
            </Link>
          </div>
          <h1>
            <span className="num">{r.number}</span> · {r.location_name}
          </h1>
          <div className="tag-meta">
            <span className="num">{fmtDateTime(r.date)}</span>
            <span>{r.reason_display}</span>
            <span>
              <span className="faint">Деньги </span>
              {r.payment_method_display.toLowerCase()}
            </span>
            <span>
              <span className="faint">Оформил </span>
              {r.author_name ?? "—"}
            </span>
            {r.status === "draft" ? <span className="stamp stamp-draft">Отменён</span> : <DocStamp status={r.status} />}
          </div>
          {r.comment && <p className="muted" style={{ margin: "8px 0 0", fontSize: 14 }}>{r.comment}</p>}
        </div>
        <div className="tag-price">
          <span className="label">К возврату</span>
          <span className="num text-danger">{fmtMoney(r.total)}</span>
        </div>
      </header>
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>Артикул</th>
              <th>Наименование</th>
              <th className="r">Количество</th>
              <th className="r">Сумма</th>
            </tr>
          </thead>
          <tbody>
            {r.lines.map((l) => (
              <tr key={l.product}>
                <td className="num">
                  <Link className="row-link" href={`/b/${brand}/products/${l.product}`}>
                    {l.sku}
                  </Link>
                </td>
                <td>{l.name}</td>
                <td className="r num">
                  {fmtNumber(l.quantity)} <span className="faint">{l.unit_display}</span>
                </td>
                <td className="r num">{fmtMoney(l.amount)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {b.role === "admin" && r.status === "posted" && <CancelReturn brand={brand} id={r.id} number={r.number} />}
    </>
  );
}
