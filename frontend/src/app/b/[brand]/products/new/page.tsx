import Link from "next/link";
import ProductForm from "@/components/ProductForm";
import { first, type SP } from "@/lib/query";
import { serverApi } from "@/lib/server-api";
import type { Category, SchemaItem } from "@/lib/types";

export const metadata = { title: "Новый товар" };

export default async function NewProductPage({
  params,
  searchParams,
}: {
  params: Promise<{ brand: string }>;
  searchParams: Promise<SP>;
}) {
  const { brand } = await params;
  const categories = await serverApi<Category[]>(`/b/${brand}/categories/`);
  const cat = Number(first((await searchParams).category));
  const defaultCategory = categories.some((c) => c.id === cat) ? cat : undefined;
  const schema = defaultCategory ? await serverApi<SchemaItem[]>(`/b/${brand}/categories/${defaultCategory}/schema/`) : [];

  return (
    <>
      <nav className="crumbs" aria-label="Путь">
        <Link href={`/b/${brand}/products`}>Товары</Link>
        <span aria-hidden>/</span>
        <span>Новый товар</span>
      </nav>
      <div className="page-head">
        <h1>Новый товар</h1>
      </div>
      <ProductForm brand={brand} categories={categories} initialSchema={schema} defaultCategory={defaultCategory} />
    </>
  );
}
