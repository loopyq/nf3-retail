import { notFound } from "next/navigation";
import { getBrand, getMe, serverApi } from "@/lib/server-api";
import type { Location } from "@/lib/types";
import PosScreen from "./PosScreen";

export const metadata = { title: "Продажа" };

export default async function PosPage({ params }: { params: Promise<{ brand: string; store: string }> }) {
  const { brand, store } = await params;
  const [b, me, locations] = await Promise.all([getBrand(brand), getMe(), serverApi<Location[]>(`/b/${brand}/locations/`)]);
  const current = locations.find((l) => String(l.id) === store && l.kind === "store" && l.is_active);
  if (!current) notFound();
  const stores = locations.filter((l) => l.kind === "store" && l.is_active);
  return (
    <PosScreen
      brand={brand}
      store={current}
      stores={stores}
      locations={locations.filter((l) => l.is_active)}
      isAdmin={b.role === "admin"}
      seller={me.full_name}
    />
  );
}
