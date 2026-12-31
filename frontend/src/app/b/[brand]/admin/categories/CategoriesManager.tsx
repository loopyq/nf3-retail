"use client";

import { Plus } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import FormError from "@/components/FormError";
import Modal from "@/components/Modal";
import { ApiError, clientApi } from "@/lib/client-api";
import { flattenTree } from "@/lib/format";
import { SLUG_RE, slugify } from "@/lib/slug";
import type { Attribute, Category } from "@/lib/types";
import { errorText, toast } from "@/lib/toast";

type Link_ = { attribute: number; is_required: boolean };
type Draft = { id?: number; name: string; slug: string; parent: number | null; sort_order: number; attributes: Link_[] };

export default function CategoriesManager({
  brand,
  categories,
  attributes,
}: {
  brand: string;
  categories: Category[];
  attributes: Attribute[];
}) {
  const router = useRouter();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);

  const tree = useMemo(() => flattenTree(categories), [categories]);
  const byId = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);
  const attrById = useMemo(() => new Map(attributes.map((a) => [a.id, a])), [attributes]);

  // Товаров вместе с подкатегориями
  const totals = useMemo(() => {
    const out = new Map<number, number>();
    const add = (id: number, n: number, seen = new Set<number>()) => {
      if (seen.has(id)) return;
      seen.add(id);
      out.set(id, (out.get(id) ?? 0) + n);
      const p = byId.get(id)?.parent;
      if (p != null) add(p, n, seen);
    };
    for (const c of categories) add(c.id, c.products_count);
    return out;
  }, [categories, byId]);

  // Подкатегории редактируемой — их нельзя выбрать родителем
  const blocked = useMemo(() => {
    const out = new Set<number>();
    if (!draft?.id) return out;
    const stack = [draft.id];
    while (stack.length) {
      const id = stack.pop()!;
      out.add(id);
      for (const c of categories) if (c.parent === id) stack.push(c.id);
    }
    return out;
  }, [draft?.id, categories]);

  // Характеристики, унаследованные от родителей выбранного родителя
  const inherited = useMemo(() => {
    const out: { attr: Attribute; from: string; required: boolean }[] = [];
    let cur = draft?.parent != null ? byId.get(draft.parent) : undefined;
    const seen = new Set<number>();
    const chain: Category[] = [];
    while (cur && !seen.has(cur.id)) {
      seen.add(cur.id);
      chain.unshift(cur);
      cur = cur.parent != null ? byId.get(cur.parent) : undefined;
    }
    for (const c of chain)
      for (const l of c.attributes) {
        const a = attrById.get(l.attribute);
        if (a && !out.some((x) => x.attr.id === a.id)) out.push({ attr: a, from: c.name, required: l.is_required });
      }
    return out;
  }, [draft?.parent, byId, attrById]);

  function open(d: Draft) {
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
      await clientApi(`/b/${brand}/categories/${id ? `${id}/` : ""}`, { method: id ? "PATCH" : "POST", body });
      setDraft(null);
      toast.success(id ? `Категория «${body.name}» сохранена` : `Категория «${body.name}» добавлена`);
      router.refresh();
    } catch (err) {
      setError(err instanceof ApiError ? err : new ApiError(0, null));
      toast.error(errorText(err, "Не удалось сохранить."));
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!draft?.id || !confirm(`Удалить категорию «${draft.name}»?`)) return;
    setBusy(true);
    try {
      await clientApi(`/b/${brand}/categories/${draft.id}/`, { method: "DELETE" });
      toast.success(`Категория «${draft.name}» удалена`);
      setDraft(null);
      router.refresh();
    } catch (err) {
      setError(err instanceof ApiError ? err : new ApiError(0, null));
      toast.error(errorText(err, "Не удалось удалить."));
    } finally {
      setBusy(false);
    }
  }

  function toggleAttr(id: number, on: boolean) {
    setDraft((d) =>
      d ? { ...d, attributes: on ? [...d.attributes, { attribute: id, is_required: false }] : d.attributes.filter((l) => l.attribute !== id) } : d,
    );
  }
  function toggleRequired(id: number, on: boolean) {
    setDraft((d) => (d ? { ...d, attributes: d.attributes.map((l) => (l.attribute === id ? { ...l, is_required: on } : l)) } : d));
  }

  const inheritedIds = new Set(inherited.map((i) => i.attr.id));
  const fe = error?.fields ?? {};

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Категории</h1>
          <p>Дерево категорий. Подкатегория получает характеристики всех родительских категорий.</p>
        </div>
        <button className="btn btn-primary" onClick={() => open({ name: "", slug: "", parent: null, sort_order: 0, attributes: [] })}>
          <Plus /> Добавить категорию
        </button>
      </div>

      {categories.length === 0 ? (
        <div className="panel">
          <div className="empty">
            <h3>Категорий пока нет</h3>
            <p>Товар всегда принадлежит категории. Создайте хотя бы одну, например «Основной ассортимент».</p>
            {attributes.length === 0 && (
              <p className="faint">
                Если товарам нужны свойства вроде цвета или размера — сначала заведите их в разделе{" "}
                <Link href={`/b/${brand}/admin/attributes`} style={{ textDecoration: "underline" }}>
                  «Характеристики»
                </Link>
                .
              </p>
            )}
            <button className="btn btn-primary" onClick={() => open({ name: "", slug: "", parent: null, sort_order: 0, attributes: [] })}>
              <Plus /> Добавить категорию
            </button>
          </div>
        </div>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Категория</th>
                <th>Свои характеристики</th>
                <th className="r">Товаров, с подкатегориями</th>
                <th className="actions" aria-label="Действия" />
              </tr>
            </thead>
            <tbody>
              {tree.map((c) => (
                <tr key={c.id}>
                  <td style={{ paddingLeft: 12 + c.depth * 22, fontWeight: c.depth === 0 ? 600 : 400 }}>
                    {c.depth > 0 && <span className="faint" aria-hidden>└ </span>}
                    {c.name}
                    <div className="cell-sub num" style={{ fontWeight: 400 }}>{c.slug}</div>
                  </td>
                  <td className="muted">
                    {c.attributes
                      .map((l) => attrById.get(l.attribute))
                      .filter(Boolean)
                      .map((a, i) => (
                        <span key={a!.id}>
                          {i > 0 && ", "}
                          {a!.name}
                          {c.attributes.find((l) => l.attribute === a!.id)?.is_required && <span className="faint">*</span>}
                        </span>
                      ))}
                    {c.attributes.length === 0 && "—"}
                  </td>
                  <td className="r num">{totals.get(c.id) ?? 0}</td>
                  <td className="actions">
                    <button
                      className="btn btn-sm"
                      onClick={() => open({ id: c.id, name: c.name, slug: c.slug, parent: c.parent, sort_order: c.sort_order, attributes: c.attributes })}
                    >
                      Изменить
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="faint" style={{ margin: 0, padding: "8px 12px", fontSize: 13, borderTop: "1px solid var(--line)" }}>
            * — обязательная характеристика
          </p>
        </div>
      )}

      <Modal open={!!draft} title={draft?.id ? "Изменить категорию" : "Новая категория"} onClose={() => setDraft(null)}>
        {draft && (
          <form onSubmit={save} noValidate>
            <FormError message={error?.message} />
            <div className="form-grid">
              <label className="field wide">
                <span>Название</span>
                <input
                  className="input"
                  value={draft.name}
                  aria-invalid={!!fe.name}
                  onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                />
                {fe.name && <span className="error">{fe.name}</span>}
              </label>
              <div className="field wide">
                <span>Адрес на сайте</span>
                <div className="input-unit">
                  <input
                    className="input num"
                    value={draft.slug}
                    placeholder={slugify(draft.name || "kategoriya")}
                    aria-invalid={!!fe.slug || (!!draft.slug && !SLUG_RE.test(draft.slug))}
                    aria-label="Адрес категории на сайте"
                    onChange={(e) => setDraft({ ...draft, slug: e.target.value.toLowerCase() })}
                  />
                  <button type="button" className="btn" disabled={!draft.name} onClick={() => setDraft({ ...draft, slug: slugify(draft.name) })}>
                    По названию
                  </button>
                </div>
                {fe.slug ? <span className="error">{fe.slug}</span> : <small>Пусто — будет сделан из названия</small>}
              </div>
              <label className="field">
                <span>Родительская категория</span>
                <select
                  className="select"
                  value={draft.parent ?? ""}
                  aria-invalid={!!fe.parent}
                  onChange={(e) => setDraft({ ...draft, parent: e.target.value ? Number(e.target.value) : null })}
                >
                  <option value="">— верхний уровень —</option>
                  {tree.map((c) => (
                    <option key={c.id} value={c.id} disabled={blocked.has(c.id)}>
                      {"  ".repeat(c.depth)}
                      {c.name}
                    </option>
                  ))}
                </select>
                {fe.parent && <span className="error">{fe.parent}</span>}
              </label>
              <label className="field">
                <span>Порядок</span>
                <input
                  className="input num"
                  type="number"
                  min={0}
                  value={draft.sort_order}
                  onChange={(e) => setDraft({ ...draft, sort_order: Number(e.target.value) || 0 })}
                />
              </label>
            </div>

            <div className="label" style={{ margin: "20px 0 8px" }}>
              Характеристики товаров этой категории
            </div>
            {attributes.length === 0 ? (
              <p className="muted" style={{ margin: 0, fontSize: 14 }}>
                Справочник характеристик пуст. Добавьте их в разделе «Характеристики».
              </p>
            ) : (
              <div className="table-wrap" style={{ maxHeight: 300, overflowY: "auto" }}>
                <table className="table">
                  <thead>
                    <tr>
                      <th>Характеристика</th>
                      <th>Использовать</th>
                      <th>Обязательная</th>
                    </tr>
                  </thead>
                  <tbody>
                    {inherited.map(({ attr, from, required }) => (
                      <tr key={`i${attr.id}`} className="row-off">
                        <td>
                          {attr.name} <span className="faint">— из «{from}»</span>
                        </td>
                        <td>наследуется</td>
                        <td>{required ? "да" : "нет"}</td>
                      </tr>
                    ))}
                    {attributes
                      .filter((a) => !inheritedIds.has(a.id))
                      .map((a) => {
                        const link = draft.attributes.find((l) => l.attribute === a.id);
                        return (
                          <tr key={a.id}>
                            <td>
                              {a.name}
                              <span className="faint"> · {a.type_display}</span>
                            </td>
                            <td>
                              <label className="check">
                                <input type="checkbox" checked={!!link} onChange={(e) => toggleAttr(a.id, e.target.checked)} />
                                <span className="sr-only">Использовать {a.name}</span>
                              </label>
                            </td>
                            <td>
                              <label className="check">
                                <input
                                  type="checkbox"
                                  disabled={!link}
                                  checked={!!link?.is_required}
                                  onChange={(e) => toggleRequired(a.id, e.target.checked)}
                                />
                                <span className="sr-only">{a.name} обязательна</span>
                              </label>
                            </td>
                          </tr>
                        );
                      })}
                  </tbody>
                </table>
              </div>
            )}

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
