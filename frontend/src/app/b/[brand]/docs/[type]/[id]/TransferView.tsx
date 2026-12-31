import Link from "next/link";
import DocStamp from "@/components/DocStamp";
import ExportButton from "@/components/ExportButton";
import DocumentEditor from "@/components/DocumentEditor";
import { fmtDateTime, fmtNumber } from "@/lib/format";
import { serverApi } from "@/lib/server-api";
import type { BrandRef, Location, Me, TransferDoc } from "@/lib/types";
import TransferActions from "./TransferActions";

export default async function TransferView({ brand, b, me, doc }: { brand: string; b: BrandRef; me: Me; doc: TransferDoc }) {
  const isAdmin = b.role === "admin";
  const canCancelShipment = isAdmin || doc.author_name === me.full_name;
  const sent = doc.lines.reduce((s, l) => s + Number(l.quantity), 0);
  const received = doc.lines.reduce((s, l) => s + Number(l.quantity_received ?? 0), 0);

  return (
    <>
      <nav className="crumbs" aria-label="Путь">
        <Link href={`/b/${brand}/docs/transfers`}>Перемещения</Link>
        <span aria-hidden>/</span>
        <span className="num">{doc.number}</span>
      </nav>

      <header className="tag doc-tag">
        <div className="tag-main">
          <div className="tag-sku">
            <span className="label">Перемещение</span>
            <span className="num">{doc.number}</span>
          </div>
          <h1 className="route">
            <span>{doc.source_name}</span>
            <span className="route-arrow" aria-label="в">→</span>
            <span>{doc.destination_name}</span>
          </h1>
          <div className="tag-meta">
            <span className="num">{fmtDateTime(doc.date)}</span>
            <span>
              <span className="faint">Автор </span>
              {doc.author_name ?? "—"}
            </span>
            <DocStamp status={doc.status} />
          </div>
        </div>
        {doc.status !== "draft" && (
          <div className="tag-actions">
            <ExportButton href={`/api/b/${brand}/export/doc/transfers/${doc.id}/`} />
          </div>
        )}
      </header>

      <ol className="timeline" aria-label="Ход перемещения">
        <li className="done">
          <span className="label">Создано</span>
          <span className="num">{fmtDateTime(doc.created_at)}</span>
        </li>
        <li className={doc.shipped_at ? "done" : doc.status === "draft" ? "current" : ""}>
          <span className="label">Отправлено</span>
          {doc.shipped_at ? (
            <span>
              <span className="num">{fmtDateTime(doc.shipped_at)}</span>
              {doc.shipped_by_name && <span className="faint">, {doc.shipped_by_name}</span>}
            </span>
          ) : (
            <span className="faint">ещё нет</span>
          )}
        </li>
        <li className={doc.received_at ? "done" : doc.status === "shipped" ? "current" : ""}>
          <span className="label">Принято</span>
          {doc.received_at ? (
            <span>
              <span className="num">{fmtDateTime(doc.received_at)}</span>
              {doc.received_by_name && <span className="faint">, {doc.received_by_name}</span>}
            </span>
          ) : (
            <span className="faint">ещё нет</span>
          )}
        </li>
      </ol>

      {doc.status === "draft" ? (
        <DocumentEditor
          brand={brand}
          kind="transfers"
          doc={doc}
          locations={await serverApi<Location[]>(`/b/${brand}/locations/`)}
          isAdmin={isAdmin}
          currentUser={me.full_name}
          timezone={b.timezone}
        />
      ) : doc.status === "shipped" ? (
        <TransferActions brand={brand} doc={doc} mode="receive" canCancelShipment={canCancelShipment} isAdmin={isAdmin} />
      ) : (
        <>
          {doc.comment && (
            <p className="muted" style={{ margin: "0 0 14px" }}>
              {doc.comment}
            </p>
          )}
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th style={{ width: 40 }}>№</th>
                  <th>Артикул</th>
                  <th>Наименование</th>
                  <th className="r">Отправлено</th>
                  <th className="r">Принято</th>
                  <th className="r">Расхождение</th>
                  <th>Ед.</th>
                </tr>
              </thead>
              <tbody>
                {doc.lines.map((l, i) => {
                  const diff = Number(l.discrepancy ?? 0);
                  return (
                    <tr key={l.product} className={diff ? "row-short" : undefined}>
                      <td className="num faint">{i + 1}</td>
                      <td className="num">
                        <Link className="row-link" href={`/b/${brand}/products/${l.product}`}>
                          {l.sku}
                        </Link>
                      </td>
                      <td>{l.name}</td>
                      <td className="r num">{fmtNumber(l.quantity)}</td>
                      <td className="r num">{fmtNumber(l.quantity_received ?? 0)}</td>
                      <td className={`r num${diff ? " text-danger" : " faint"}`}>{diff ? `−${fmtNumber(diff)}` : "—"}</td>
                      <td className="muted">{l.unit_display}</td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr>
                  <td colSpan={3} className="label">
                    Итого
                  </td>
                  <td className="r num">{fmtNumber(sent)}</td>
                  <td className="r num">{fmtNumber(received)}</td>
                  <td className={`r num${sent !== received ? " text-danger" : ""}`}>{sent !== received ? `−${fmtNumber(sent - received)}` : "—"}</td>
                  <td />
                </tr>
              </tfoot>
            </table>
          </div>
          {sent !== received && (
            <p className="muted" style={{ fontSize: 14, marginTop: 10 }}>
              Недостача при приёмке списана с отправителя при отправке и не поступила получателю — она попадёт в отчёт о расхождениях.
            </p>
          )}
          {isAdmin && (
            <div style={{ marginTop: 16 }}>
              <TransferActions brand={brand} doc={doc} mode="received" canCancelShipment={false} isAdmin={isAdmin} />
            </div>
          )}
        </>
      )}
    </>
  );
}
