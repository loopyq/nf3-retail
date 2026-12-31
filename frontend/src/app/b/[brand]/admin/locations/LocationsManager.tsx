"use client";

import { Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import FormError from "@/components/FormError";
import Modal from "@/components/Modal";
import { ApiError, clientApi } from "@/lib/client-api";
import type { Location, LocationKind } from "@/lib/types";
import { errorText, toast } from "@/lib/toast";

type Draft = Omit<Location, "id" | "kind_display"> & { id?: number };

const EMPTY: Draft = { kind: "warehouse", code: "", name: "", address: "", is_active: true, sort_order: 0 };

export default function LocationsManager({ brand, locations }: { brand: string; locations: Location[] }) {
  const router = useRouter();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);

  function edit(d: Draft) {
    setError(null);
    setDraft(d);
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!draft) return;
    setBusy(true);
    setError(null);
    const { id, ...body } = draft;
    try {
      await clientApi(`/b/${brand}/locations/${id ? `${id}/` : ""}`, { method: id ? "PATCH" : "POST", body });
      setDraft(null);
      toast.success(id ? `«${body.name}»: изменения сохранены` : `Добавлено: «${body.name}»`);
      router.refresh();
    } catch (err) {
      setError(err instanceof ApiError ? err : new ApiError(0, null));
      toast.error(errorText(err, "Не удалось сохранить."));
    } finally {
      setBusy(false);
    }
  }

  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setDraft((d) => (d ? { ...d, [k]: v } : d));
  const fe = error?.fields ?? {};

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Склады и точки</h1>
          <p>Остатки ведутся отдельно по каждому. Продавать можно только с точки продаж.</p>
        </div>
        <button className="btn btn-primary" onClick={() => edit({ ...EMPTY })}>
          <Plus /> Добавить
        </button>
      </div>

      {locations.length === 0 ? (
        <div className="panel">
          <div className="empty">
            <h3>Пока ни одного склада или точки</h3>
            <p>Добавьте основной склад и точки продаж — после этого можно будет приходовать товар и продавать.</p>
            <button className="btn btn-primary" onClick={() => edit({ ...EMPTY })}>
              <Plus /> Добавить склад
            </button>
          </div>
        </div>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Название</th>
                <th>Тип</th>
                <th>Код</th>
                <th>Адрес</th>
                <th>Состояние</th>
                <th className="actions" aria-label="Действия" />
              </tr>
            </thead>
            <tbody>
              {locations.map((l) => (
                <tr key={l.id} className={l.is_active ? undefined : "row-off"}>
                  <td style={{ fontWeight: 500 }}>{l.name}</td>
                  <td className="muted">{l.kind_display}</td>
                  <td className="num">{l.code}</td>
                  <td className="muted">{l.address || "—"}</td>
                  <td>
                    {l.is_active ? (
                      <span className="stamp stamp-ok">Работает</span>
                    ) : (
                      <span className="stamp stamp-draft">Отключён</span>
                    )}
                  </td>
                  <td className="actions">
                    <button className="btn btn-sm" onClick={() => edit({ ...l })}>
                      Изменить
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Modal open={!!draft} title={draft?.id ? "Изменить склад или точку" : "Новый склад или точка"} onClose={() => setDraft(null)}>
        {draft && (
          <form onSubmit={save} noValidate>
            <FormError message={error?.message} />
            <div className="form-grid">
              <label className="field">
                <span>Тип</span>
                <select className="select" value={draft.kind} onChange={(e) => set("kind", e.target.value as LocationKind)}>
                  <option value="warehouse">Склад</option>
                  <option value="store">Точка продаж</option>
                </select>
              </label>
              <label className="field">
                <span>Код</span>
                <input
                  className="input num"
                  value={draft.code}
                  onChange={(e) => set("code", e.target.value)}
                  aria-invalid={!!fe.code}
                  placeholder={draft.id ? "" : "создастся автоматически"}
                />
                {fe.code ? (
                  <span className="error">{fe.code}</span>
                ) : (
                  <small>{draft.id ? "Короткий, для документов и Excel" : `Можно не заполнять — будет ${draft.kind === "warehouse" ? "WH1, WH2…" : "S1, S2…"}`}</small>
                )}
              </label>
              <label className="field wide">
                <span>Название</span>
                <input
                  className="input"
                  value={draft.name}
                  onChange={(e) => set("name", e.target.value)}
                  aria-invalid={!!fe.name}
                  required
                />
                {fe.name && <span className="error">{fe.name}</span>}
              </label>
              <label className="field wide">
                <span>Адрес</span>
                <input className="input" value={draft.address} onChange={(e) => set("address", e.target.value)} />
              </label>
              <label className="field">
                <span>Порядок в списках</span>
                <input
                  className="input num"
                  type="number"
                  min={0}
                  value={draft.sort_order}
                  onChange={(e) => set("sort_order", Number(e.target.value) || 0)}
                />
              </label>
              <div className="field" style={{ justifyContent: "flex-end" }}>
                <label className="check">
                  <input type="checkbox" checked={draft.is_active} onChange={(e) => set("is_active", e.target.checked)} />
                  Работает
                </label>
              </div>
            </div>
            <div className="form-actions">
              <button type="button" className="btn btn-ghost" onClick={() => setDraft(null)}>
                Отмена
              </button>
              <button type="submit" className="btn btn-primary" disabled={busy}>
                {busy ? "Сохраняем…" : draft.id ? "Сохранить" : "Добавить"}
              </button>
            </div>
          </form>
        )}
      </Modal>
    </>
  );
}
