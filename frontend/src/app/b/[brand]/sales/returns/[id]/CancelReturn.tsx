"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { ApiError, clientApi } from "@/lib/client-api";
import { errorText, toast } from "@/lib/toast";

export default function CancelReturn({ brand, id, number }: { brand: string; id: number; number: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function cancel() {
    if (!confirm(`Отменить возврат ${number}? Товар снова спишется с точки.`)) return;
    setBusy(true);
    setError("");
    try {
      await clientApi(`/b/${brand}/returns/${id}/cancel/`, { method: "POST" });
      toast.success(`Возврат ${number} отменён`);
      router.refresh();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Не удалось отменить возврат.");
      toast.error(errorText(e, "Не удалось отменить возврат."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="form-actions" style={{ justifyContent: "flex-start" }}>
      <button type="button" className="btn btn-ghost btn-danger" onClick={cancel} disabled={busy}>
        {busy ? "Отменяем…" : "Отменить возврат"}
      </button>
      {error && <span className="text-danger" style={{ alignSelf: "center", fontSize: 14 }}>{error}</span>}
    </div>
  );
}
