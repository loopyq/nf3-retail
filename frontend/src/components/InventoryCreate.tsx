"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import FormError from "@/components/FormError";
import { ApiError, clientApi } from "@/lib/client-api";
import { nowInTz } from "@/lib/format";
import type { InventoryDoc, InventoryMode, Location } from "@/lib/types";
import { toast } from "@/lib/toast";

export default function InventoryCreate({ brand, locations, timezone }: { brand: string; locations: Location[]; timezone: string }) {
  const router = useRouter();
  const active = locations.filter((l) => l.is_active);
  const [location, setLocation] = useState<number | "">(active.length === 1 ? active[0].id : "");
  const [mode, setMode] = useState<InventoryMode>("partial");
  const [fill, setFill] = useState(true);
  const [date, setDate] = useState(nowInTz(timezone));
  const [comment, setComment] = useState("");
  const [error, setError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const doc = await clientApi<InventoryDoc>(`/b/${brand}/inventories/`, { method: "POST", body: { location: location || null, mode, date, comment } });
      if (fill) await clientApi(`/b/${brand}/inventories/${doc.id}/fill/`, { method: "POST", body: { only_nonzero: true } });
      toast.next("success", `Инвентаризация ${doc.number} начата — сканируйте или вводите факт`);
      router.push(`/b/${brand}/docs/inventories/${doc.id}`);
    } catch (err) {
      setError(err instanceof ApiError ? err : new ApiError(0, null));
      setBusy(false);
    }
  }

  const fe = error?.fields ?? {};
  return (
    <form onSubmit={create} className="panel" style={{ maxWidth: 760 }} noValidate>
      <div className="panel-body">
        <FormError message={error?.message} />
        <div className="form-grid">
          <label className="field">
            <span>Склад или точка</span>
            <select className="select" value={location} aria-invalid={!!fe.location} onChange={(e) => setLocation(e.target.value ? Number(e.target.value) : "")}>
              <option value="">— выберите —</option>
              {active.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name} ({l.kind_display.toLowerCase()})
                </option>
              ))}
            </select>
            {fe.location && <span className="error">{fe.location}</span>}
          </label>
          <label className="field">
            <span>Дата и время</span>
            <input className="input num" type="datetime-local" value={date} onChange={(e) => setDate(e.target.value)} />
          </label>
          <fieldset className="field wide choice-cards">
            <legend>Вид инвентаризации</legend>
            <label className={`choice-card${mode === "partial" ? " is-on" : ""}`}>
              <input type="radio" name="mode" checked={mode === "partial"} onChange={() => setMode("partial")} />
              <span>
                <strong>Частичная</strong>
                <small>Меняются только посчитанные товары. Подходит для выборочной проверки полки или категории.</small>
              </span>
            </label>
            <label className={`choice-card${mode === "full" ? " is-on" : ""}`}>
              <input type="radio" name="mode" checked={mode === "full"} onChange={() => setMode("full")} />
              <span>
                <strong>Полная</strong>
                <small>Всё, что числится на складе, но не посчитано, при проведении станет нулём. Для полного пересчёта склада.</small>
              </span>
            </label>
          </fieldset>
          <div className="field wide">
            <label className="check">
              <input type="checkbox" checked={fill} onChange={(e) => setFill(e.target.checked)} />
              Сразу заполнить список товарами, которые числятся на складе
            </label>
            <small>Строки появятся с учётным количеством и пустым фактом — останется посчитать.</small>
          </div>
          <label className="field wide">
            <span>Комментарий</span>
            <input className="input" value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Например: плановая, стеллажи 1–4" />
          </label>
        </div>
        <div className="form-actions">
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? "Создаём…" : "Начать подсчёт"}
          </button>
        </div>
      </div>
    </form>
  );
}
