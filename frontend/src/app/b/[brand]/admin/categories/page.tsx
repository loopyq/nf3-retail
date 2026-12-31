import { serverApi } from "@/lib/server-api";
import type { Attribute, Category } from "@/lib/types";
import CategoriesManager from "./CategoriesManager";

export const metadata = { title: "Категории" };

export default async function CategoriesPage({ params }: { params: Promise<{ brand: string }> }) {
  const { brand } = await params;
  const [categories, attributes] = await Promise.all([
    serverApi<Category[]>(`/b/${brand}/categories/`),
    serverApi<Attribute[]>(`/b/${brand}/attributes/`),
  ]);
  return <CategoriesManager brand={brand} categories={categories} attributes={attributes} />;
}
