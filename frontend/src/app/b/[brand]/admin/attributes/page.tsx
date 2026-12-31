import { serverApi } from "@/lib/server-api";
import type { Attribute } from "@/lib/types";
import AttributesManager from "./AttributesManager";

export const metadata = { title: "Характеристики" };

export default async function AttributesPage({ params }: { params: Promise<{ brand: string }> }) {
  const { brand } = await params;
  const attributes = await serverApi<Attribute[]>(`/b/${brand}/attributes/`);
  return <AttributesManager brand={brand} attributes={attributes} />;
}
