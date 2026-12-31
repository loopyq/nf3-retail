"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import FormError from "@/components/FormError";
import { ApiError, clientApi } from "@/lib/client-api";
import { errorText, toast } from "@/lib/toast";

export type BrandSettings = {
  name: string;
  slug: string;
  timezone: string;
  timezones: { value: string; label: string }[];
  sku_prefix: string;
  sku_prefix_effective: string;
};

export default function BrandSettingsForm({ brand, settings, missingBarcodes }: { brand: string; settings: BrandSettings; missingBarcodes: number }) {
  const router = useRouter();
  const [tz, setTz] = useState(settings.timezone);
  const [prefix, setPrefix] = useState(settings.sku_prefix);
  const [assigning, setAssigning] = useState(false);
  const [assigned, setAssigned] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);

  async function assign() {
    if (!confirm(`Присвоить внутренние штрихкоды EAN-13 товарам без штрихкода (${missingBarcodes})?`)) return;
    setAssigning(true);
    try {
      const r = await clientApi<{ assigned: number }>(`/b/${brand}/products/assign-barcodes/`, { method: "POST" });
      setAssigned(r.assigned);
      toast.success(`Штрихкоды присвоены: ${r.assigned}`);
      router.refresh();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Не удалось присвоить штрихкоды.");
      toast.error(errorText(err, "Не удалось присвоить штрихкоды."));
    } finally {
      setAssigning(false);
    }
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setSaved(false);
    try {
      await clientApi(`/b/${brand}/settings/`, { method: "PATCH", body: { timezone: tz, sku_prefix: prefix } });
      setSaved(true);
      toast.success("Настройки бренда сохранены");
      router.refresh();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Не удалось сохранить.");
      toast.error(errorText(err, "Не удалось сохранить."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={save} className="panel" style={{ maxWidth: 640 }}>
      <div className="panel-body">
        <FormError message={error} />
        <div className="form-grid">
          <div className="field">
            <span>Название</span>
            <div style={{ padding: "7px 0", fontWeight: 600 }}>{settings.name}</div>
          </div>
          <div className="field">
            <span>Адрес в системе</span>
            <div className="num" style={{ padding: "7px 0" }}>
              /b/{settings.slug}
            </div>
          </div>
          <label className="field wide">
            <span>Часовой пояс</span>
            <select
              className="select"
              value={tz}
              onChange={(e) => {
                setTz(e.target.value);
                setSaved(false);
              }}
            >
              {settings.timezones.map((t) => (
                <option key={t.value} value={t.value}>
                  {t.label}
                </option>
              ))}
            </select>
            <small>По нему ставятся даты документов и продаж, по нему же отчёты делятся на дни.</small>
          </label>
          <label className="field">
            <span>Префикс артикула</span>
            <input
              className="input num"
              value={prefix}
              placeholder={settings.sku_prefix_effective}
              maxLength={9}
              onChange={(e) => {
                setPrefix(e.target.value.toUpperCase());
                setSaved(false);
              }}
            />
            <small>
              Новые артикулы: <span className="num">{(prefix || settings.sku_prefix_effective) + "000123"}</span>
            </small>
          </label>
          <div className="field">
            <span>Штрихкоды</span>
            {missingBarcodes > 0 ? (
              <>
                <button type="button" className="btn" onClick={assign} disabled={assigning}>
                  {assigning ? "Присваиваем…" : `Присвоить товарам без штрихкода (${missingBarcodes})`}
                </button>
                <small>Внутренние EAN-13 «200…» — читаются сканером и печатаются на этикетках.</small>
              </>
            ) : (
              <small style={{ paddingTop: 8 }}>{assigned !== null ? `Присвоено: ${assigned}. ` : ""}У всех товаров есть штрихкод.</small>
            )}
          </div>
        </div>
        <div className="form-actions">
          {saved && <span className="text-ok" style={{ alignSelf: "center", fontSize: 14 }}>Сохранено</span>}
          <button type="submit" className="btn btn-primary" disabled={busy || (tz === settings.timezone && prefix === settings.sku_prefix)}>
            {busy ? "Сохраняем…" : "Сохранить"}
          </button>
        </div>
      </div>
    </form>
  );
}
