import { redirect } from "next/navigation";
import { serverApi } from "@/lib/server-api";
import type { Location } from "@/lib/types";
import StorePicker from "./StorePicker";

export const metadata = { title: "Продажа" };

export default async function PosIndex({ params }: { params: Promise<{ brand: string }> }) {
  const { brand } = await params;
  const stores = (await serverApi<Location[]>(`/b/${brand}/locations/?kind=store&is_active=true`)).filter((l) => l.kind === "store" && l.is_active);
  if (stores.length === 1) redirect(`/b/${brand}/pos/${stores[0].id}`);
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Продажа</h1>
          <p>Выберите точку, с которой продаёте. Выбор запомнится на этом устройстве.</p>
        </div>
      </div>
      {stores.length === 0 ? (
        <div className="panel">
          <div className="empty">
            <h3>Нет точек продаж</h3>
            <p>Продавать можно только с точки продаж. Её добавляет администратор бренда в разделе «Склады и точки».</p>
          </div>
        </div>
      ) : (
        <StorePicker brand={brand} stores={stores} />
      )}
    </>
  );
}
