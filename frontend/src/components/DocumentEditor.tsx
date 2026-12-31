"use client";

import { Trash2, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import FormError from "@/components/FormError";
import ProductPicker, { type PickerHandle } from "@/components/ProductPicker";
import { ApiError, clientApi } from "@/lib/client-api";
import { DOCS, type DocKind } from "@/lib/docs";
import { fmtNumber, nowInTz, toLocalInput } from "@/lib/format";
import { useBarcodeScanner } from "@/lib/scanner";
import type { Doc, DocLine, Location, ProductRow, Shortage, StockMatrix, TransferDoc } from "@/lib/types";
import { errorText, toast } from "@/lib/toast";

// Общие поля документа для редактора: один склад (location) или пара source → destination
type EditorDoc = Pick<Doc, "id" | "number" | "date" | "comment" | "author_name"> & {
  location?: number;
  source?: number;
  destination?: number;
  reason?: string;
  lines: DocLine[];
};

const WHOLE = new Set(["шт", "уп", "компл"]);

export default function DocumentEditor({
  brand,
  kind,
  doc,
  locations,
  isAdmin,
  currentUser,
  timezone,
}: {
  timezone: string;
  brand: string;
  kind: DocKind;
  doc?: Doc | TransferDoc;
  locations: Location[];
  isAdmin: boolean;
  currentUser: string;
}) {
  const cfg = DOCS[kind];
  const isTransfer = cfg.mode === "transfer";
  const d = doc as EditorDoc | undefined;
  const router = useRouter();
  const active = locations.filter((l) => l.is_active);
  const [location, setLocation] = useState<number | "">(
    (isTransfer ? d?.source : d?.location) ?? (active.length === 1 ? active[0].id : ""),
  );
  const [destination, setDestination] = useState<number | "">(d?.destination ?? "");
  // Дата вводится и отправляется во времени бренда: сервер понимает её в поясе бренда
  const [date, setDate] = useState(doc ? toLocalInput(doc.date) : nowInTz(timezone));
  const [reason, setReason] = useState(d?.reason ?? cfg.reasons?.[0].value ?? "");
  const [comment, setComment] = useState(doc?.comment ?? "");
  const [lines, setLines] = useState<DocLine[]>(doc?.lines ?? []);
  const [stock, setStock] = useState<Record<number, string>>({});
  const [error, setError] = useState<ApiError | null>(null);
  const [shortages, setShortages] = useState<Shortage[]>([]);
  const [busy, setBusy] = useState<"save" | "post" | "delete" | null>(null);
  const [dirty, setDirty] = useState(false);
  const docId = useRef<number | null>(doc?.id ?? null);
  const picker = useRef<PickerHandle>(null);
  const rowRefs = useRef(new Map<number, HTMLTableRowElement>());
  const [flash, setFlash] = useState<{ id: number; n: number } | null>(null);
  const [notice, setNotice] = useState("");

  // Сканер работает, даже если курсор не в поиске: код уходит в поиск товара
  useBarcodeScanner((code) => picker.current?.scan(code));

  // Остатки выбранного склада по товарам документа
  const productIds = useMemo(() => lines.map((l) => l.product).sort((a, b) => a - b).join(","), [lines]);
  useEffect(() => {
    if (!location || !productIds) return;
    let cancelled = false;
    clientApi<StockMatrix>(`/b/${brand}/stock/?location=${location}&ids=${productIds}&include_inactive=true&page_size=500`).then((m) => {
      if (cancelled) return;
      const out: Record<number, string> = {};
      for (const r of m.results) out[r.id] = r.stocks[String(location)]?.quantity ?? "0";
      setStock(out);
    });
    return () => {
      cancelled = true;
    };
  }, [brand, location, productIds]);

  // Подсветить и показать только что добавленную строку; курсор остаётся в поиске
  useEffect(() => {
    if (!flash) return;
    rowRefs.current.get(flash.id)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    const t = setTimeout(() => setFlash(null), 1200);
    return () => clearTimeout(t);
  }, [flash]);

  // Предупреждение при уходе со страницы с несохранёнными изменениями
  useEffect(() => {
    if (!dirty) return;
    const h = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", h);
    return () => window.removeEventListener("beforeunload", h);
  }, [dirty]);

  function touch() {
    setDirty(true);
    setShortages([]);
  }

  function addProduct(p: ProductRow, qty = 1) {
    touch();
    setNotice("");
    setLines((ls) => {
      const i = ls.findIndex((l) => l.product === p.id);
      if (i >= 0) {
        // Тот же товар ещё раз — прибавить к количеству в строке
        const next = [...ls];
        const q = Number(next[i].quantity.replace(",", ".")) || 0;
        next[i] = { ...next[i], quantity: String(+(q + qty).toFixed(3)) };
        return next;
      }
      return [...ls, { product: p.id, sku: p.sku, name: p.name, unit_display: p.unit_display, price: p.price, quantity: String(qty) }];
    });
    setFlash((f) => ({ id: p.id, n: (f?.n ?? 0) + 1 }));
  }

  function setQty(id: number, v: string) {
    touch();
    setLines((ls) => ls.map((l) => (l.product === id ? { ...l, quantity: v } : l)));
  }

  function removeLine(id: number) {
    touch();
    setLines((ls) => ls.filter((l) => l.product !== id));
  }

  async function save(andPost: boolean) {
    setBusy(andPost ? "post" : "save");
    setError(null);
    setShortages([]);
    const body = {
      ...(isTransfer ? { source: location || null, destination: destination || null } : { location: location || null }),
      date,
      comment,
      ...(cfg.reasons ? { reason } : {}),
      lines: lines.map((l) => ({ product: l.product, quantity: l.quantity.replace(",", ".").replace(/\s/g, "") })),
    };
    try {
      const id = docId.current;
      const saved = await clientApi<Doc>(`/b/${brand}/${cfg.api}/${id ? `${id}/` : ""}`, { method: id ? "PATCH" : "POST", body });
      if (!id) {
        // Черновик создан: дальше только PATCH, адрес — как у сохранённого документа
        docId.current = saved.id;
        window.history.replaceState(null, "", `/b/${brand}/docs/${kind}/${saved.id}`);
      }
      setDirty(false);
      if (andPost) await clientApi<Doc>(`/b/${brand}/${cfg.api}/${saved.id}/${isTransfer ? "ship" : "post"}/`, { method: "POST" });
      toast.next(
        "success",
        andPost ? (isTransfer ? `Перемещение ${saved.number} отправлено — товар в пути` : `${cfg.title} ${saved.number} проведено`) : `Черновик ${saved.number} сохранён`,
      );
      router.push(`/b/${brand}/docs/${kind}/${saved.id}`);
      router.refresh();
    } catch (err) {
      const e = err instanceof ApiError ? err : new ApiError(0, null);
      toast.error(errorText(e));
      const data = e.data as { shortages?: Shortage[] } | null;
      if (data?.shortages) setShortages(data.shortages);
      setError(e);
      setBusy(null);
    }
  }

  async function remove() {
    const id = docId.current;
    if (!id || !confirm(`Удалить черновик${doc ? ` ${doc.number}` : ""}?`)) return;
    setBusy("delete");
    try {
      await clientApi(`/b/${brand}/${cfg.api}/${id}/`, { method: "DELETE" });
      setDirty(false);
      toast.next("success", "Черновик удалён");
      router.push(`/b/${brand}/docs/${kind}`);
      router.refresh();
    } catch (err) {
      setError(err instanceof ApiError ? err : new ApiError(0, null));
      setBusy(null);
    }
  }

  const fe = error?.fields ?? {};
  const lineErrors = (error?.data as { lines?: Record<string, string[]>[] } | null)?.lines;
  const short = new Map(shortages.map((s) => [Number(s.product_id), s]));
  const totalQty = lines.reduce((s, l) => s + (Number(l.quantity.replace(",", ".")) || 0), 0);
  const canDelete = doc && (isAdmin || doc.author_name === currentUser);

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        save(false);
      }}
      noValidate
    >
      {error && !shortages.length && <FormError message={typeof fe.lines === "string" && !lineErrors ? fe.lines : error.message} />}
      {shortages.length > 0 && (
        <div className="alert alert-error" role="alert" style={{ marginBottom: 14 }}>
          <strong>Не хватает товара — документ сохранён, но не {isTransfer ? "отправлен" : "проведён"}.</strong>
          <ul className="shortage-list">
            {shortages.map((s) => (
              <li key={s.product_id}>
                <span className="num">{s.sku}</span> {s.name} — на «{s.location}» есть <span className="num">{fmtNumber(s.available)}</span>, нужно{" "}
                <span className="num">{fmtNumber(s.required)}</span> {s.unit}
              </li>
            ))}
          </ul>
        </div>
      )}

      <section className="panel doc-head">
        <div className="panel-body form-grid">
          <label className="field">
            <span>{cfg.locationLabel}</span>
            <select
              className="select"
              value={location}
              aria-invalid={!!fe.location}
              onChange={(e) => {
                touch();
                setLocation(e.target.value ? Number(e.target.value) : "");
              }}
            >
              <option value="">— выберите склад или точку —</option>
              {active.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name} ({l.kind_display.toLowerCase()})
                </option>
              ))}
            </select>
            {(fe.location || fe.source) && <span className="error">{fe.location || fe.source}</span>}
          </label>
          {isTransfer && (
            <label className="field">
              <span>Куда</span>
              <select
                className="select"
                value={destination}
                aria-invalid={!!fe.destination}
                onChange={(e) => {
                  touch();
                  setDestination(e.target.value ? Number(e.target.value) : "");
                }}
              >
                <option value="">— выберите получателя —</option>
                {active
                  .filter((l) => l.id !== location)
                  .map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.name} ({l.kind_display.toLowerCase()})
                    </option>
                  ))}
              </select>
              {fe.destination && <span className="error">{fe.destination}</span>}
            </label>
          )}
          <label className="field">
            <span>Дата и время</span>
            <input
              className="input num"
              type="datetime-local"
              value={date}
              aria-invalid={!!fe.date}
              onChange={(e) => {
                touch();
                setDate(e.target.value);
              }}
            />
            {fe.date && <span className="error">{fe.date}</span>}
          </label>
          {cfg.reasons && (
            <label className="field">
              <span>Причина</span>
              <select
                className="select"
                value={reason}
                onChange={(e) => {
                  touch();
                  setReason(e.target.value);
                }}
              >
                {cfg.reasons.map((r) => (
                  <option key={r.value} value={r.value}>
                    {r.label}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label className="field wide">
            <span>Комментарий</span>
            <input
              className="input"
              value={comment}
              onChange={(e) => {
                touch();
                setComment(e.target.value);
              }}
            />
          </label>
        </div>
      </section>

      <section className="panel" style={{ marginTop: 16 }}>
        <div className="panel-head">
          <h2>Товары</h2>
          <span className="faint num" style={{ fontSize: 13 }}>
            {lines.length} поз. · {fmtNumber(totalQty)} ед.
          </span>
        </div>
        <div className="panel-body" style={{ paddingBottom: 8 }}>
          <ProductPicker
            ref={picker}
            brand={brand}
            onPick={addProduct}
            onNotFound={(code) => setNotice(`Товар «${code}» не найден среди активных товаров бренда.`)}
            autoFocus={!doc}
          />
          {notice && (
            <div className="alert alert-error" role="status" style={{ marginTop: 8 }}>
              {notice}
            </div>
          )}
        </div>
        {lines.length === 0 ? (
          <p className="muted" style={{ padding: "4px 16px 16px", margin: 0, fontSize: 14 }}>
            Найдите товар по названию или артикулу либо сканируйте штрихкоды подряд — каждый добавится строкой, повторный скан прибавит единицу.
            Чтобы сразу указать количество, введите «12*код».
          </p>
        ) : (
          <div className="lines-scroll">
<table className="table doc-lines">
            <thead>
              <tr>
                <th style={{ width: 40 }}>№</th>
                <th>Артикул</th>
                <th>Наименование</th>
                <th className="r">{isTransfer ? "У отправителя" : location ? "На складе" : "Остаток"}</th>
                <th className="r" style={{ width: 150 }}>
                  Количество
                </th>
                <th>Ед.</th>
                {cfg.sign < 0 && <th className="r">Останется</th>}
                <th className="actions" aria-label="Удалить" />
              </tr>
            </thead>
            <tbody>
              {lines.map((l, i) => {
                const have = Number(stock[l.product] ?? l.stock ?? 0);
                const q = Number(l.quantity.replace(",", ".")) || 0;
                const after = have + cfg.sign * q;
                const err = lineErrors?.[i] ? Object.values(lineErrors[i]).flat()[0] : undefined;
                const lacks = short.has(l.product) || (cfg.sign < 0 && !!location && after < 0);
                return (
                  <tr
                    key={l.product}
                    ref={(el) => {
                      if (el) rowRefs.current.set(l.product, el);
                      else rowRefs.current.delete(l.product);
                    }}
                    className={[lacks ? "row-short" : "", flash?.id === l.product ? "row-flash" : ""].join(" ").trim() || undefined}
                  >
                    <td className="num faint">{i + 1}</td>
                    <td className="num">{l.sku}</td>
                    <td>
                      {l.name}
                      {err && <div className="error" style={{ fontSize: 12.5 }}>{err}</div>}
                    </td>
                    <td className="r num muted">{location ? fmtNumber(have) : "—"}</td>
                    <td className="r">
                      <input
                        key={flash?.id === l.product ? flash.n : 0}
                        className="input num qty-input"
                        value={l.quantity}
                        inputMode={WHOLE.has(l.unit_display) ? "numeric" : "decimal"}
                        aria-label={`Количество: ${l.name}`}
                        aria-invalid={!!err || lacks}
                        onChange={(e) => setQty(l.product, e.target.value)}
                        onKeyDown={(e) => {
                          // Enter в количестве — вернуться к поиску следующего товара
                          if (e.key === "Enter") {
                            e.preventDefault();
                            picker.current?.focus();
                          }
                        }}
                      />
                    </td>
                    <td className="muted">{l.unit_display}</td>
                    {cfg.sign < 0 && <td className={`r num ${after < 0 ? "text-danger" : "muted"}`}>{location ? fmtNumber(after) : "—"}</td>}
                    <td className="actions">
                      <button type="button" className="btn btn-ghost icon-btn" aria-label={`Убрать ${l.name}`} onClick={() => removeLine(l.product)}>
                        <X />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
</div>
        )}
      </section>

      <div className="form-actions sticky-actions">
        {canDelete && (
          <button type="button" className="btn btn-ghost btn-danger" style={{ marginRight: "auto" }} onClick={remove} disabled={!!busy}>
            <Trash2 /> Удалить черновик
          </button>
        )}
        <button type="submit" className="btn" disabled={!!busy}>
          {busy === "save" ? "Сохраняем…" : "Сохранить черновик"}
        </button>
        <button type="button" className="btn btn-primary" disabled={!!busy || lines.length === 0} onClick={() => save(true)}>
          {busy === "post" ? (isTransfer ? "Отправляем…" : "Проводим…") : isTransfer ? "Отправить" : "Провести"}
        </button>
      </div>
    </form>
  );
}
