import { redirect } from "next/navigation";

export default async function DocsIndex({ params }: { params: Promise<{ brand: string }> }) {
  const { brand } = await params;
  redirect(`/b/${brand}/docs/receipts`);
}
