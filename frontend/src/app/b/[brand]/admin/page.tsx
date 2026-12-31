import { redirect } from "next/navigation";

export default async function AdminIndex({ params }: { params: Promise<{ brand: string }> }) {
  const { brand } = await params;
  redirect(`/b/${brand}/admin/locations`);
}
