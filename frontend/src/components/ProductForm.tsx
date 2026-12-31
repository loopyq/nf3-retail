"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import FormError from "@/components/FormError";
import { ApiError, clientApi } from "@/lib/client-api";
import { flattenTree } from "@/lib/format";
import type { AttrValue, Category, Product, SchemaItem } from "@/lib/types";
import { UNITS } from "@/lib/types";
import { SLUG_RE, slugify } from "@/lib/slug";
import { errorText, toast } from "@/lib/toast";

type Values = {
  sku: string;
  barcode: string;
  name: string;
  slug: string;
  category: number | "";
  unit: string;
  price: string;
  description: string;
  is_active: boolean;
};

// В форме все значения характеристик — строки; приведение к типу делает сервер
type AttrDraft = Record<string, string>;

function toDraft(attrs: Record<string, AttrValue>): AttrDraft {
  const out: AttrDraft = {};
  for (const [k, v] of Object.entries(attrs)) out[k] = typeof v === "boolean" ? (v ? "true" : "false") : String(v);
  return out;
}

export default function ProductForm({
  brand,
  categories,
  product,
  initialSchema,
  defaultCategory,
}: {
  brand: string;
  categories: Category[];
  product?: Product;
  initialSchema: SchemaItem[];
  defaultCategory?: number;
}) {
  const router = useRouter();
  const tree = useMemo(() => flattenTree(categories), [categories]);
  const [v, setV] = useState<Values>({
    sku: product?.sku ?? "",
    barcode: product?.barcode ?? "",
    name: product?.name ?? "",
    slug: product?.slug ?? "",
    category: product?.category ?? defaultCategory ?? "",
    unit: product?.unit ?? "pcs",
    price: product?.price ?? "",
    description: product?.description ?? "",
    is_active: product?.is_active ?? true,
  });
  const [attrs, setAttrs] = useState<AttrDraft>(toDraft(product?.attributes ?? {}));
  const [schema, setSchema] = useState<SchemaItem[]>(initialSchema);
  const [schemaFor, setSchemaFor] = useState<number | "">(v.category);
  const [error, setError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (v.category === schemaFor) return;
    if (v.category === "") {
      setSchema([]);
      setSchemaFor("");
      return;
    }
    let cancelled = false;
    clientApi<SchemaItem[]>(`/b/${brand}/categories/${v.category}/schema/`).then((s) => {
      if (!cancelled) {
        setSchema(s);
        setSchemaFor(v.category);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [v.category, schemaFor, brand]);

  const set = <K extends keyof Values>(k: K, val: Values[K]) => setV((p) => ({ ...p, [k]: val }));

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const attributes: Record<string, string> = {};
    for (const s of schema) if (attrs[s.code] !== undefined && attrs[s.code] !== "") attributes[s.code] = attrs[s.code];
    const body = { ...v, price: v.price.replace(",", ".").replace(/\s/g, "") || "0", attributes };
    try {
      const saved = await clientApi<Product>(`/b/${brand}/products/${product ? `${product.id}/` : ""}`, {
        method: product ? "PATCH" : "POST",
        body,
      });
      toast.next("success", product ? "Изменения товара сохранены" : `Товар создан: ${saved.sku}, штрихкод ${saved.barcode}`);
      router.push(`/b/${brand}/products/${saved.id}`);
      router.refresh();
    } catch (err) {
      setError(err instanceof ApiError ? err : new ApiError(0, null));
      toast.error(errorText(err, "Не удалось сохранить товар."));
      setBusy(false);
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  }

  const fe = error?.fields ?? {};
  // Ошибки характеристик приходят вложенным объектом {attributes: {code: msg}}
  const attrErrors = useMemo(() => error?.nested("attributes") ?? {}, [error]);

  return (
    <form onSubmit={save} noValidate className="product-form">
      <FormError message={error?.message} />

      <section className="panel">
        <div className="panel-head">
          <h2>Основное</h2>
        </div>
        <div className="panel-body form-grid">
          <label className="field">
            <span>Артикул</span>
            <input
              className="input num"
              value={v.sku}
              placeholder={product ? "" : "создастся автоматически"}
              aria-invalid={!!fe.sku}
              onChange={(e) => set("sku", e.target.value)}
            />
            {fe.sku ? <span className="error">{fe.sku}</span> : <small>{product ? "Очистите поле — выдастся новый" : "Оставьте пустым — выдаст счётчик бренда"}</small>}
          </label>
          <label className="field">
            <span>Штрихкод</span>
            <input
              className="input num"
              value={v.barcode}
              inputMode="numeric"
              placeholder={product ? "" : "создастся автоматически"}
              aria-invalid={!!fe.barcode}
              onChange={(e) => set("barcode", e.target.value)}
            />
            {fe.barcode ? (
              <span className="error">{fe.barcode}</span>
            ) : (
              <small>Заводской штрихкод можно отсканировать сюда; пусто — внутренний EAN-13</small>
            )}
          </label>
          <label className="field wide">
            <span>Наименование</span>
            <input className="input" value={v.name} aria-invalid={!!fe.name} onChange={(e) => set("name", e.target.value)} />
            {fe.name && <span className="error">{fe.name}</span>}
          </label>
          <label className="field">
            <span>Категория</span>
            <select
              className="select"
              value={v.category}
              aria-invalid={!!fe.category}
              onChange={(e) => set("category", e.target.value ? Number(e.target.value) : "")}
            >
              <option value="">— выберите —</option>
              {tree.map((c) => (
                <option key={c.id} value={c.id}>
                  {"  ".repeat(c.depth)}
                  {c.name}
                </option>
              ))}
            </select>
            {fe.category && <span className="error">{fe.category}</span>}
          </label>
          <label className="field">
            <span>Цена, ₽</span>
            <input className="input num" value={v.price} inputMode="decimal" placeholder="0,00" aria-invalid={!!fe.price} onChange={(e) => set("price", e.target.value)} />
            {fe.price && <span className="error">{fe.price}</span>}
          </label>
          <label className="field">
            <span>Единица</span>
            <select className="select" value={v.unit} onChange={(e) => set("unit", e.target.value)}>
              {UNITS.map((u) => (
                <option key={u.value} value={u.value}>
                  {u.label}
                </option>
              ))}
            </select>
          </label>
          <div className="field" style={{ justifyContent: "flex-end" }}>
            <label className="check">
              <input type="checkbox" checked={v.is_active} onChange={(e) => set("is_active", e.target.checked)} />
              Активен — доступен в документах и продажах
            </label>
          </div>
          <div className="field wide">
            <span>Адрес на сайте</span>
            <div className="input-unit">
              <span className="slug-prefix num">…/</span>
              <input
                className="input num"
                value={v.slug}
                placeholder={slugify(v.name || "naimenovanie")}
                aria-invalid={!!fe.slug || (!!v.slug && !SLUG_RE.test(v.slug))}
                aria-label="Адрес на сайте"
                onChange={(e) => set("slug", e.target.value.toLowerCase())}
              />
              <button type="button" className="btn" onClick={() => set("slug", slugify(v.name))} disabled={!v.name}>
                По названию
              </button>
            </div>
            {fe.slug ? (
              <span className="error">{fe.slug}</span>
            ) : (
              <small>
                {product
                  ? "При переименовании товара адрес не меняется — чтобы не ломались ссылки на сайте"
                  : "Пусто — будет сделан из названия"}
              </small>
            )}
          </div>
          <label className="field wide">
            <span>Описание</span>
            <textarea className="textarea" rows={4} value={v.description} onChange={(e) => set("description", e.target.value)} />
          </label>
        </div>
      </section>

      <section className="panel" style={{ marginTop: 16 }}>
        <div className="panel-head">
          <h2>Характеристики</h2>
          {schemaFor !== v.category && <span className="faint" style={{ fontSize: 13 }}>Загружаем…</span>}
        </div>
        <div className="panel-body">
          {v.category === "" ? (
            <p className="muted" style={{ margin: 0 }}>
              Выберите категорию — здесь появятся её характеристики.
            </p>
          ) : schema.length === 0 ? (
            <p className="muted" style={{ margin: 0 }}>
              У этой категории нет характеристик.
            </p>
          ) : (
            <div className="form-grid">
              {schema.map((s) => {
                const val = attrs[s.code] ?? "";
                const err = attrErrors[s.code];
                const setA = (x: string) => setAttrs((a) => ({ ...a, [s.code]: x }));
                const label = (
                  <span>
                    {s.name}
                    {s.unit && `, ${s.unit}`}
                    {s.is_required && <span style={{ color: "var(--accent)" }}> *</span>}
                  </span>
                );
                return (
                  <label className="field" key={s.code}>
                    {label}
                    {s.type === "choice" ? (
                      <select className="select" value={val} aria-invalid={!!err} onChange={(e) => setA(e.target.value)}>
                        <option value="">—</option>
                        {s.options.map((o) => (
                          <option key={o} value={o}>
                            {o}
                          </option>
                        ))}
                      </select>
                    ) : s.type === "bool" ? (
                      <select className="select" value={val} aria-invalid={!!err} onChange={(e) => setA(e.target.value)}>
                        <option value="">не указано</option>
                        <option value="true">да</option>
                        <option value="false">нет</option>
                      </select>
                    ) : (
                      <input
                        className={`input${s.type === "number" ? " num" : ""}`}
                        value={val}
                        inputMode={s.type === "number" ? "decimal" : undefined}
                        aria-invalid={!!err}
                        onChange={(e) => setA(e.target.value)}
                      />
                    )}
                    {err ? <span className="error">{err}</span> : s.inherited_from && <small>из категории «{s.inherited_from}»</small>}
                  </label>
                );
              })}
            </div>
          )}
        </div>
      </section>

      {!product && (
        <p className="faint" style={{ fontSize: 13, margin: "12px 0 0" }}>
          Фото и документы добавляются в карточке товара после создания.
        </p>
      )}

      <div className="form-actions sticky-actions">
        <button type="button" className="btn btn-ghost" onClick={() => router.back()}>
          Отмена
        </button>
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {busy ? "Сохраняем…" : product ? "Сохранить" : "Создать товар"}
        </button>
      </div>
    </form>
  );
}
