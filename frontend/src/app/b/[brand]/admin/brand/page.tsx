import { serverApi } from "@/lib/server-api";
import BrandSettingsForm, { type BrandSettings } from "./BrandSettingsForm";

export const metadata = { title: "Настройки бренда" };

export default async function BrandSettingsPage({ params }: { params: Promise<{ brand: string }> }) {
  const { brand } = await params;
  const [settings, codes] = await Promise.all([
    serverApi<BrandSettings>(`/b/${brand}/settings/`),
    serverApi<{ missing: number }>(`/b/${brand}/products/assign-barcodes/`),
  ]);
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Бренд</h1>
          <p>Общие настройки. Название и адрес бренда меняет владелец системы.</p>
        </div>
      </div>
      <BrandSettingsForm brand={brand} settings={settings} missingBarcodes={codes.missing} />
    </>
  );
}
