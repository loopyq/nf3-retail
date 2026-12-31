import Link from "next/link";
import { notFound } from "next/navigation";
import DocumentEditor from "@/components/DocumentEditor";
import InventoryCreate from "@/components/InventoryCreate";
import { DOCS, isDocKind } from "@/lib/docs";
import { getBrand, getMe, serverApi } from "@/lib/server-api";
import type { Location } from "@/lib/types";

export async function generateMetadata({ params }: { params: Promise<{ type: string }> }) {
  const { type } = await params;
  return { title: isDocKind(type) ? DOCS[type].createLabel : "Документ" };
}

export default async function NewDocPage({ params }: { params: Promise<{ brand: string; type: string }> }) {
  const { brand, type } = await params;
  if (!isDocKind(type)) notFound();
  const [b, me, locations] = await Promise.all([getBrand(brand), getMe(), serverApi<Location[]>(`/b/${brand}/locations/`)]);
  const cfg = DOCS[type];

  return (
    <>
      <nav className="crumbs" aria-label="Путь">
        <Link href={`/b/${brand}/docs/${type}`}>{cfg.plural}</Link>
        <span aria-hidden>/</span>
        <span>Новый документ</span>
      </nav>
      <div className="page-head">
        <div>
          <h1>{cfg.createLabel}</h1>
          <p>{cfg.hint}</p>
        </div>
        {type === "receipts" && (
          <Link className="btn" href={`/b/${brand}/import?kind=receipt`}>
            Загрузить из Excel
          </Link>
        )}
      </div>
      {locations.filter((l) => l.is_active).length === 0 ? (
        <div className="panel">
          <div className="empty">
            <h3>Нет ни одного склада</h3>
            <p>Документы оформляются по складу или точке. Их заводит администратор бренда.</p>
          </div>
        </div>
      ) : cfg.mode === "inventory" ? (
        <InventoryCreate brand={brand} locations={locations} timezone={b.timezone} />
      ) : (
        <DocumentEditor brand={brand} kind={type} locations={locations} isAdmin={b.role === "admin"} currentUser={me.full_name} timezone={b.timezone} />
      )}
    </>
  );
}
