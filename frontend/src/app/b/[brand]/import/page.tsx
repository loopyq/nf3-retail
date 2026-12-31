import { first, type SP } from "@/lib/query";
import { getBrand, serverApi } from "@/lib/server-api";
import type { Category, InventoryListRow, Location, Page } from "@/lib/types";
import ImportWizard from "./ImportWizard";

export const metadata = { title: "Загрузка из Excel" };

export default async function ImportPage({ params, searchParams }: { params: Promise<{ brand: string }>; searchParams: Promise<SP> }) {
  const { brand } = await params;
  const sp = await searchParams;
  const b = await getBrand(brand);
  const [locations, categories, inventories] = await Promise.all([
    serverApi<Location[]>(`/b/${brand}/locations/`),
    serverApi<Category[]>(`/b/${brand}/categories/`),
    serverApi<Page<InventoryListRow>>(`/b/${brand}/inventories/?status=draft&page_size=100`),
  ]);
  const isAdmin = b.role === "admin";
  const want = first(sp.kind);
  const kind = want === "receipt" || want === "inventory" || (want === "products" && isAdmin) ? want : isAdmin ? "products" : "receipt";
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Загрузка из Excel</h1>
          <p>Скачайте шаблон, заполните и загрузите. Сначала покажем, что изменится и какие строки с ошибками, — без изменений в базе.</p>
        </div>
      </div>
      <ImportWizard
        brand={brand}
        isAdmin={isAdmin}
        initialKind={kind as "products" | "receipt" | "inventory"}
        initialInventory={Number(first(sp.inventory)) || undefined}
        locations={locations.filter((l) => l.is_active)}
        categories={categories}
        inventories={inventories.results}
      />
    </>
  );
}
