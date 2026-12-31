"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { ApiError, clientApi } from "@/lib/client-api";
import { fmtNumber } from "@/lib/format";
import type { ProductStock as Row } from "@/lib/types";
import { errorText, toast } from "@/lib/toast";

export default function ProductStock({ brand, productId, rows, unit }: { brand: string; productId: number; rows: Row[]; unit: string }) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [mins, setMins] = useState<Record<number, string>>({});
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const total = rows.reduce((s, r) => s + Number(r.quantity), 0);

  function start() {
    setMins(Object.fromEntries(rows.map((r) => [r.location, Number(r.min_quantity) ? fmtNumber(r.min_quantity).replace(/\s/g, "") : ""])));
    setError("");
    setEditing(true);
  }

  async function save() {
    setBusy(true);
    setError("");
    try {
      await clientApi(`/b/${brand}/products/${productId}/stock/`, {
        method: "PATCH",
        body: rows.map((r) => ({ location: r.location, min_quantity: (mins[r.location] || "0").replace(",", ".") })),
      });
      setEditing(false);
      toast.success("Минимальные остатки сохранены");
      router.refresh();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Не удалось сохранить.");
      toast.error(errorText(e, "Не удалось сохранить."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel">
      <div className="panel-head">
        <h2>Остатки по складам</h2>
        {rows.length > 0 &&
          (editing ? (
            <div style={{ display: "flex", gap: 6 }}>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditing(false)} disabled={busy}>
                Отмена
              </button>
              <button type="button" className="btn btn-primary btn-sm" onClick={save} disabled={busy}>
                {busy ? "Сохраняем…" : "Сохранить минимумы"}
              </button>
            </div>
          ) : (
            <button type="button" className="btn btn-sm" onClick={start}>
              Задать минимумы
            </button>
          ))}
      </div>
      {error && (
        <div className="alert alert-error" style={{ margin: 12 }}>
          {error}
        </div>
      )}
      {rows.length === 0 ? (
        <p className="muted" style={{ padding: 16, margin: 0 }}>
          Складов пока нет.
        </p>
      ) : (
        <table className="table">
          <thead>
            <tr>
              <th>Склад / точка</th>
              <th className="r">Остаток</th>
              <th className="r" style={{ width: 140 }}>
                Минимум
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.location} className={r.is_active ? undefined : "row-off"}>
                <td>
                  {r.location_name}
                  <span className="faint">{r.kind === "store" ? " · точка" : " · склад"}</span>
                  {!r.is_active && <span className="faint"> · отключён</span>}
                </td>
                <td className={`r num${r.low ? " text-danger" : ""}`}>
                  {fmtNumber(r.quantity)} <span className="faint">{unit}</span>
                  {Number(r.in_transit) > 0 && <span className="cell-transit">+{fmtNumber(r.in_transit)} в пути</span>}
                </td>
                <td className="r">
                  {editing ? (
                    <input
                      className="input num qty-input"
                      inputMode="decimal"
                      value={mins[r.location] ?? ""}
                      placeholder="0"
                      aria-label={`Минимум для ${r.location_name}`}
                      onChange={(e) => setMins((m) => ({ ...m, [r.location]: e.target.value }))}
                    />
                  ) : Number(r.min_quantity) > 0 ? (
                    <span className="num muted">{fmtNumber(r.min_quantity)}</span>
                  ) : (
                    <span className="faint">—</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td className="label">Всего</td>
              <td className="r num" style={{ fontWeight: 600 }}>
                {fmtNumber(total)} <span className="faint">{unit}</span>
              </td>
              <td />
            </tr>
          </tfoot>
        </table>
      )}
    </section>
  );
}
