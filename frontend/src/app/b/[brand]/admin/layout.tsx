import { redirect } from "next/navigation";
import AdminTabs from "@/components/AdminTabs";
import { getBrand } from "@/lib/server-api";

// Панель администратора бренда — отдельный раздел со своей навигацией. Сотрудники сюда не попадают.
export default async function AdminLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ brand: string }>;
}) {
  const { brand: slug } = await params;
  const brand = await getBrand(slug);
  if (brand.role !== "admin") redirect(`/b/${slug}`);
  return (
    <>
      <div className="admin-band">
        <span className="label">Администрирование бренда</span>
        <AdminTabs base={`/b/${slug}/admin`} />
      </div>
      {children}
    </>
  );
}
