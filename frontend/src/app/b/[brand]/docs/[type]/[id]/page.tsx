import Link from "next/link";
import { notFound } from "next/navigation";
import DocStamp from "@/components/DocStamp";
import ExportButton from "@/components/ExportButton";
import DocumentEditor from "@/components/DocumentEditor";
import { DOCS, isDocKind } from "@/lib/docs";
import { fmtDateTime, fmtMoney, fmtNumber } from "@/lib/format";
import { getBrand, getMe, serverApi } from "@/lib/server-api";
import type { Doc, InventoryDoc, Location, TransferDoc } from "@/lib/types";
import InventoryView from "./InventoryView";
import TransferView from "./TransferView";
import UnpostButton from "./UnpostButton";

export async function generateMetadata({ params }: { params: Promise<{ brand: string; type: string; id: string }> }) {
  const { brand, type, id } = await params;
  if (!isDocKind(type)) return {};
  const d = await serverApi<Doc>(`/b/${brand}/${DOCS[type].api}/${id}/`);
  return { title: `${DOCS[type].title} ${d.number}` };
}

export default async function DocPage({ params }: { params: Promise<{ brand: string; type: string; id: string }> }) {
  const { brand, type, id } = await params;
  if (!isDocKind(type)) notFound();
  const cfg = DOCS[type];
  const [b, me, raw] = await Promise.all([getBrand(brand), getMe(), serverApi<Doc | TransferDoc | InventoryDoc>(`/b/${brand}/${cfg.api}/${id}/`)]);
  if (cfg.mode === "transfer") return <TransferView brand={brand} b={b} me={me} doc={raw as TransferDoc} />;
  if (cfg.mode === "inventory") return <InventoryView brand={brand} b={b} me={me} doc={raw as InventoryDoc} />;
  const doc = raw as Doc;
  const isAdmin = b.role === "admin";
  const total = doc.lines.reduce((s, l) => s + Number(l.quantity), 0);
  const sum = doc.lines.reduce((s, l) => s + Number(l.quantity) * Number(l.price), 0);

  const crumbs = (
    <nav className="crumbs" aria-label="Путь">
      <Link href={`/b/${brand}/docs/${type}`}>{cfg.plural}</Link>
      <span aria-hidden>/</span>
      <span className="num">{doc.number}</span>
    </nav>
  );

  const head = (
    <header className="tag doc-tag">
      <div className="tag-main">
        <div className="tag-sku">
          <span className="label">{cfg.title}</span>
          <span className="num">{doc.number}</span>
        </div>
        <h1>
          {cfg.locationLabel}: {doc.location_name}
        </h1>
        <div className="tag-meta">
          <span className="num">{fmtDateTime(doc.date)}</span>
          {doc.reason_display && <span>{doc.reason_display}</span>}
          <span>
            <span className="faint">Автор </span>
            {doc.author_name ?? "—"}
          </span>
          <DocStamp status={doc.status} />
        </div>
      </div>
    </header>
  );

  if (doc.status === "draft") {
    return (
      <>
        {crumbs}
        {head}
        <DocumentEditor brand={brand} kind={type} doc={doc} locations={await serverApi<Location[]>(`/b/${brand}/locations/`)} isAdmin={isAdmin} currentUser={me.full_name} timezone={b.timezone} />
      </>
    );
  }

  return (
    <>
      {crumbs}
      {head}
      <div className="doc-posted-bar">
        <span className="muted">
          Проведён {fmtDateTime(doc.posted_at)}
          {doc.posted_by_name && `, ${doc.posted_by_name}`}. Остатки изменены; чтобы исправить документ, отмените проведение.
        </span>
        <div style={{ display: "flex", gap: 8, alignItems: "flex-start" }}>
          <ExportButton href={`/api/b/${brand}/export/doc/${type}/${doc.id}/`} />
          {isAdmin && <UnpostButton brand={brand} api={cfg.api} id={doc.id} number={doc.number} />}
        </div>
      </div>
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
              <th className="r">Количество</th>
              <th>Ед.</th>
              <th className="r">Цена</th>
              <th className="r">Сумма</th>
            </tr>
          </thead>
          <tbody>
            {doc.lines.map((l, i) => (
              <tr key={l.product}>
                <td className="num faint">{i + 1}</td>
                <td className="num">
                  <Link className="row-link" href={`/b/${brand}/products/${l.product}`}>
                    {l.sku}
                  </Link>
                </td>
                <td>{l.name}</td>
                <td className="r num">
                  {cfg.sign < 0 ? "−" : "+"}
                  {fmtNumber(l.quantity)}
                </td>
                <td className="muted">{l.unit_display}</td>
                <td className="r num muted">{fmtMoney(l.price)}</td>
                <td className="r num">{fmtMoney(Number(l.quantity) * Number(l.price))}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td colSpan={3} className="label">
                Итого
              </td>
              <td className="r num">{fmtNumber(total)}</td>
              <td colSpan={2} />
              <td className="r num">{fmtMoney(sum)}</td>
            </tr>
          </tfoot>
        </table>
      </div>
      <p className="faint" style={{ fontSize: 13, marginTop: 8 }}>
        Суммы — в текущих ценах продажи.
      </p>
    </>
  );
}
