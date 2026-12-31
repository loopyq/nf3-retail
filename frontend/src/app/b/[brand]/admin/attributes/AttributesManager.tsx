"use client";

import { Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import FormError from "@/components/FormError";
import Modal from "@/components/Modal";
import { ApiError, clientApi } from "@/lib/client-api";
import type { Attribute, AttrType } from "@/lib/types";
import { errorText, toast } from "@/lib/toast";

type Draft = {
  id?: number;
  code: string;
  name: string;
  type: AttrType;
  unit: string;
  is_filterable: boolean;
  sort_order: number;
  optionsText: string;
};

const EMPTY: Draft = { code: "", name: "", type: "string", unit: "", is_filterable: true, sort_order: 0, optionsText: "" };

const TYPE_HELP: Record<AttrType, string> = {
  string: "Произвольный текст. В фильтрах не участвует.",
  number: "Число, например мощность или объём. В фильтре — диапазон «от — до».",
  bool: "Да или нет. В фильтре — переключатель.",
  choice: "Значение из списка. В фильтре — галочки с количеством товаров.",
};

// Подсказка кода из названия: транслитерация в латиницу
const TR: Record<string, string> = {
  а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "e", ж: "zh", з: "z", и: "i", й: "y", к: "k", л: "l", м: "m",
  н: "n", о: "o", п: "p", р: "r", с: "s", т: "t", у: "u", ф: "f", х: "h", ц: "c", ч: "ch", ш: "sh", щ: "sch",
  ъ: "", ы: "y", ь: "", э: "e", ю: "yu", я: "ya",
};
function suggestCode(name: string) {
  const s = [...name.toLowerCase()].map((ch) => TR[ch] ?? ch).join("");
  return s.replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").replace(/^(\d)/, "a_$1").slice(0, 40);
}

export default function AttributesManager({ brand, attributes }: { brand: string; attributes: Attribute[] }) {
  const router = useRouter();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [codeTouched, setCodeTouched] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);

  function open(d: Draft) {
    setError(null);
    setCodeTouched(!!d.id);
    setDraft(d);
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!draft) return;
    setBusy(true);
    setError(null);
    const { id, optionsText, ...rest } = draft;
    const body = {
      ...rest,
      options: draft.type === "choice" ? optionsText.split("\n").map((s) => s.trim()).filter(Boolean) : [],
    };
    try {
      await clientApi(`/b/${brand}/attributes/${id ? `${id}/` : ""}`, { method: id ? "PATCH" : "POST", body });
      setDraft(null);
      toast.success(id ? `Характеристика «${body.name}» сохранена` : `Характеристика «${body.name}» добавлена`);
      router.refresh();
    } catch (err) {
      setError(err instanceof ApiError ? err : new ApiError(0, null));
      toast.error(errorText(err, "Не удалось сохранить."));
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!draft?.id || !confirm(`Удалить характеристику «${draft.name}»?`)) return;
    setBusy(true);
    try {
      await clientApi(`/b/${brand}/attributes/${draft.id}/`, { method: "DELETE" });
      toast.success(`Характеристика «${draft.name}» удалена`);
      setDraft(null);
      router.refresh();
    } catch (err) {
      setError(err instanceof ApiError ? err : new ApiError(0, null));
      toast.error(errorText(err, "Не удалось удалить."));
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
          <h1>Характеристики</h1>
          <p>Справочник свойств товаров. Какие из них нужны товару, определяет его категория.</p>
        </div>
        <button className="btn btn-primary" onClick={() => open({ ...EMPTY })}>
          <Plus /> Добавить характеристику
        </button>
      </div>

      {attributes.length === 0 ? (
        <div className="panel">
          <div className="empty">
            <h3>Характеристик пока нет</h3>
            <p>Например: цвет, размер, мощность, материал. После создания привяжите их к категориям.</p>
            <button className="btn btn-primary" onClick={() => open({ ...EMPTY })}>
              <Plus /> Добавить характеристику
            </button>
          </div>
        </div>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Название</th>
                <th>Код</th>
                <th>Тип</th>
                <th>Варианты</th>
                <th className="r">Категорий</th>
                <th>Фильтр</th>
                <th className="actions" aria-label="Действия" />
              </tr>
            </thead>
            <tbody>
              {attributes.map((a) => (
                <tr key={a.id}>
                  <td style={{ fontWeight: 500 }}>
                    {a.name}
                    {a.unit && <span className="faint">, {a.unit}</span>}
                  </td>
                  <td className="num muted">{a.code}</td>
                  <td className="muted">{a.type_display}</td>
                  <td className="muted" style={{ maxWidth: 320 }}>
                    {a.type === "choice" ? a.options.join(", ") : "—"}
                  </td>
                  <td className="r num">{a.categories_count}</td>
                  <td className="muted">{a.is_filterable && a.type !== "string" ? "да" : "нет"}</td>
                  <td className="actions">
                    <button
                      className="btn btn-sm"
                      onClick={() =>
                        open({
                          id: a.id,
                          code: a.code,
                          name: a.name,
                          type: a.type,
                          unit: a.unit,
                          is_filterable: a.is_filterable,
                          sort_order: a.sort_order,
                          optionsText: a.options.join("\n"),
                        })
                      }
                    >
                      Изменить
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Modal open={!!draft} title={draft?.id ? "Изменить характеристику" : "Новая характеристика"} onClose={() => setDraft(null)}>
        {draft && (
          <form onSubmit={save} noValidate>
            <FormError message={error?.message} />
            <div className="form-grid">
              <label className="field">
                <span>Название</span>
                <input
                  className="input"
                  value={draft.name}
                  aria-invalid={!!fe.name}
                  onChange={(e) => {
                    set("name", e.target.value);
                    if (!codeTouched) set("code", suggestCode(e.target.value));
                  }}
                />
                {fe.name && <span className="error">{fe.name}</span>}
              </label>
              <label className="field">
                <span>Код</span>
                <input
                  className="input num"
                  value={draft.code}
                  disabled={!!draft.id}
                  aria-invalid={!!fe.code}
                  onChange={(e) => {
                    setCodeTouched(true);
                    set("code", e.target.value);
                  }}
                />
                {fe.code ? (
                  <span className="error">{fe.code}</span>
                ) : (
                  <small>{draft.id ? "Код не меняется" : "Латиница, для фильтров и Excel"}</small>
                )}
              </label>
              <label className="field">
                <span>Тип</span>
                <select className="select" value={draft.type} onChange={(e) => set("type", e.target.value as AttrType)} aria-invalid={!!fe.type}>
                  <option value="string">Текст</option>
                  <option value="number">Число</option>
                  <option value="bool">Да / нет</option>
                  <option value="choice">Выбор из списка</option>
                </select>
                {fe.type ? <span className="error">{fe.type}</span> : <small>{TYPE_HELP[draft.type]}</small>}
              </label>
              <label className="field">
                <span>Единица измерения</span>
                <input className="input" value={draft.unit} placeholder="Вт, мм, кг" onChange={(e) => set("unit", e.target.value)} />
              </label>
              {draft.type === "choice" && (
                <label className="field wide">
                  <span>Варианты — каждый с новой строки</span>
                  <textarea
                    className="textarea"
                    rows={6}
                    value={draft.optionsText}
                    aria-invalid={!!fe.options}
                    onChange={(e) => set("optionsText", e.target.value)}
                  />
                  {fe.options ? <span className="error">{fe.options}</span> : <small>Порядок строк — порядок в фильтре</small>}
                </label>
              )}
              <label className="field">
                <span>Порядок</span>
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
                  <input
                    type="checkbox"
                    checked={draft.is_filterable}
                    disabled={draft.type === "string"}
                    onChange={(e) => set("is_filterable", e.target.checked)}
                  />
                  Показывать в фильтрах
                </label>
              </div>
            </div>
            <div className="form-actions">
              {draft.id && (
                <button type="button" className="btn btn-ghost btn-danger" style={{ marginRight: "auto" }} onClick={remove} disabled={busy}>
                  Удалить
                </button>
              )}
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
