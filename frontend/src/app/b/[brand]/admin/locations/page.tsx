import { serverApi } from "@/lib/server-api";
import type { Location } from "@/lib/types";
import LocationsManager from "./LocationsManager";

export const metadata = { title: "Склады и точки" };

export default async function LocationsPage({ params }: { params: Promise<{ brand: string }> }) {
  const { brand } = await params;
  const locations = await serverApi<Location[]>(`/b/${brand}/locations/`);
  return <LocationsManager brand={brand} locations={locations} />;
}
