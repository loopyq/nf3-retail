import Link from "next/link";
import ProductForm from "@/components/ProductForm";
import { serverApi } from "@/lib/server-api";
import type { Category, Product, SchemaItem } from "@/lib/types";

export const metadata = { title: "Изменить товар" };

export default async function EditProductPage({ params }: { params: Promise<{ brand: string; id: string }> }) {
  const { brand, id } = await params;
  const [product, categories] = await Promise.all([
    serverApi<Product>(`/b/${brand}/products/${id}/`),
    serverApi<Category[]>(`/b/${brand}/categories/`),
  ]);
  const schema = await serverApi<SchemaItem[]>(`/b/${brand}/categories/${product.category}/schema/`);

  return (
    <>
      <nav className="crumbs" aria-label="Путь">
        <Link href={`/b/${brand}/products`}>Товары</Link>
        <span aria-hidden>/</span>
        <Link href={`/b/${brand}/products/${product.id}`}>
          <span className="num">{product.sku}</span> {product.name}
        </Link>
        <span aria-hidden>/</span>
        <span>Изменение</span>
      </nav>
      <div className="page-head">
        <h1>Изменить товар</h1>
      </div>
      <ProductForm brand={brand} categories={categories} product={product} initialSchema={schema} />
    </>
  );
}
