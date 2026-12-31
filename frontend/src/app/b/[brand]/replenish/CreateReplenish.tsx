"use client";

import { ArrowRightLeft } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { ApiError, clientApi } from "@/lib/client-api";
import { errorText, toast } from "@/lib/toast";

type Created = { transfers: { id: number; number: string; source_name: string; lines: number }[]; uncovered: number };

export default function CreateReplenish({ brand, destination, source, drafts }: { brand: string; destination: number; source?: string; drafts: number }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState<Created | null>(null);

  async function create() {
    setBusy(true);
    setError("");
    try {
      const r = await clientApi<Created>(`/b/${brand}/transfers/replenish/`, { method: "POST", body: { destination, ...(source ? { source: Number(source) } : {}) } });
      setDone(r);
      toast.success(`Создано черновиков перемещений: ${r.transfers.length}`);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Не удалось создать перемещения.");
      toast.error(errorText(e, "Не удалось создать перемещения."));
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <div className="alert" role="status">
        <strong>Созданы черновики перемещений.</strong> Проверьте количество и отправьте каждое со склада или точки-отправителя:
        <ul className="shortage-list">
          {done.transfers.map((t) => (
            <li key={t.id}>
              <Link className="row-link num" href={`/b/${brand}/docs/transfers/${t.id}`}>
                {t.number}
              </Link>{" "}
              — с «{t.source_name}», {t.lines} поз.
            </li>
          ))}
        </ul>
      </div>
    );
  }

  return (
    <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
      <button type="button" className="btn btn-primary" onClick={create} disabled={busy}>
        <ArrowRightLeft /> {busy ? "Создаём…" : drafts > 1 ? `Создать ${drafts} перемещения — по одному на отправителя` : "Создать перемещение"}
      </button>
      <span className="faint" style={{ fontSize: 13 }}>
        Создаются черновики: перед отправкой их можно поправить.
      </span>
      {error && <span className="text-danger">{error}</span>}
    </div>
  );
}
