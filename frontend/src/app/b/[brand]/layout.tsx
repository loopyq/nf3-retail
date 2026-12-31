import AppShell from "@/components/AppShell";
import { getBrand, getMe } from "@/lib/server-api";

export default async function BrandLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ brand: string }>;
}) {
  const { brand: slug } = await params;
  const [me, brand] = await Promise.all([getMe(), getBrand(slug)]);
  return (
    <AppShell brand={brand} brands={me.brands} userName={me.full_name}>
      {children}
    </AppShell>
  );
}
