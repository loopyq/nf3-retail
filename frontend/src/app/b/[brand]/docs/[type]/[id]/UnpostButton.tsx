"use client";

import { Undo2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ApiError, clientApi } from "@/lib/client-api";
import { fmtNumber } from "@/lib/format";
import type { Shortage } from "@/lib/types";
import { errorText, toast } from "@/lib/toast";

export default function UnpostButton({ brand, api, id, number }: { brand: string; api: string; id: number; number: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ message: string; shortages: Shortage[] } | null>(null);

  async function unpost() {
    if (!confirm(`Отменить проведение ${number}? Остатки вернутся к состоянию до документа, он станет черновиком.`)) return;
    setBusy(true);
    setError(null);
    try {
      await clientApi(`/b/${brand}/${api}/${id}/unpost/`, { method: "POST" });
      toast.success(`Проведение ${number} отменено — документ снова черновик`);
      router.refresh();
    } catch (err) {
      const e = err instanceof ApiError ? err : new ApiError(0, null);
      toast.error(errorText(e));
      setError({ message: e.message, shortages: (e.data as { shortages?: Shortage[] } | null)?.shortages ?? [] });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 8 }}>
      <button type="button" className="btn" onClick={unpost} disabled={busy}>
        <Undo2 /> {busy ? "Отменяем…" : "Отменить проведение"}
      </button>
      {error && (
        <div className="alert alert-error" role="alert" style={{ maxWidth: 520 }}>
          {error.shortages.length ? "Отменить нельзя: товар из документа уже израсходован." : error.message}
          {error.shortages.length > 0 && (
            <ul className="shortage-list">
              {error.shortages.map((s) => (
                <li key={s.product_id}>
                  <span className="num">{s.sku}</span> {s.name} — на «{s.location}» осталось <span className="num">{fmtNumber(s.available)}</span>, а отмена уберёт{" "}
                  <span className="num">{fmtNumber(s.required)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
