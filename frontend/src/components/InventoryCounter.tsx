"use client";

import { ListPlus, Trash2, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import Modal from "@/components/Modal";
import ProductPicker, { type PickerHandle } from "@/components/ProductPicker";
import { ApiError, clientApi } from "@/lib/client-api";
import { fmtMoney, fmtNumber } from "@/lib/format";
import { parseQtyCode, useBarcodeScanner } from "@/lib/scanner";
import type { BookChange, InventoryDoc, InventoryLine, ProductRow } from "@/lib/types";
import { errorText, toast } from "@/lib/toast";

type Filter = "all" | "uncounted" | "diff";
const n = (v: string | null | undefined) => (v == null || v === "" ? null : Number(String(v).replace(",", ".").replace(/\s/g, "")));

export default function InventoryCounter({ brand, doc, canDelete }: { brand: string; doc: InventoryDoc; canDelete: boolean }) {
  const router = useRouter();
  const api = `/b/${brand}/inventories/${doc.id}`;
  const [lines, setLines] = useState<InventoryLine[]>(doc.lines);
  const [drafts, setDrafts] = useState<Record<number, string>>({});
  const [saving, setSaving] = useState<Set<number>>(new Set());
  const [filter, setFilter] = useState<Filter>("all");
  const [find, setFind] = useState("");
  const [notice, setNotice] = useState<{ kind: "ok" | "warn"; text: string } | null>(null);
  const [flash, setFlash] = useState<{ id: number; n: number } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [changes, setChanges] = useState<BookChange[] | null>(null);
  const [error, setError] = useState("");
  const picker = useRef<PickerHandle>(null);
  const rowRefs = useRef(new Map<number, HTMLTableRowElement>());

  useEffect(() => {
    if (!flash) return;
    rowRefs.current.get(flash.id)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    const t = setTimeout(() => setFlash(null), 1200);
    return () => clearTimeout(t);
  }, [flash]);

  function upsert(line: InventoryLine) {
    setLines((ls) => {
      const i = ls.findIndex((l) => l.product === line.product);
      if (i < 0) return [line, ...ls];
      const next = [...ls];
      next[i] = line;
      return next;
    });
    setDrafts((d) => {
      const { [line.product]: _, ...rest } = d;
      return rest;
    });
    setFlash((f) => ({ id: line.product, n: (f?.n ?? 0) + 1 }));
  }

  async function count(product: number, quantity: number | null, op: "add" | "set") {
    setSaving((s) => new Set(s).add(product));
    try {
      const line = await clientApi<InventoryLine>(`${api}/count/`, { method: "POST", body: { product, quantity, op } });
      upsert(line);
      return line;
    } catch (e) {
      setNotice({ kind: "warn", text: e instanceof ApiError ? e.message : "Не удалось сохранить подсчёт." });
      return null;
    } finally {
      setSaving((s) => {
        const next = new Set(s);
        next.delete(product);
        return next;
      });
    }
  }

  // Скан или выбор товара: +1 (или +N при «N*код»)
  async function onPick(p: ProductRow, qty: number) {
    const line = await count(p.id, qty, "add");
    if (line) setNotice({ kind: "ok", text: `${p.sku} ${p.name}: посчитано ${fmtNumber(line.quantity_counted ?? 0)} ${p.unit_display}` });
  }

  // Код, уже есть в ведомости, — считаем без поиска на сервере
  function onScan(raw: string) {
    const { qty, code } = parseQtyCode(raw);
    const lc = code.toLowerCase();
    const l = lines.find((x) => x.barcode === code || x.sku.toLowerCase() === lc);
    if (l) {
      count(l.product, qty, "add").then((line) => line && setNotice({ kind: "ok", text: `${l.sku} ${l.name}: посчитано ${fmtNumber(line.quantity_counted ?? 0)} ${l.unit_display}` }));
    } else picker.current?.scan(raw);
  }
  useBarcodeScanner(onScan);

  async function commit(l: InventoryLine) {
    const raw = drafts[l.product];
    if (raw === undefined) return;
    const v = n(raw);
    if (v !== null && (!Number.isFinite(v) || v < 0)) {
      setNotice({ kind: "warn", text: `${l.sku}: факт должен быть числом не меньше нуля.` });
      return;
    }
    if (v === n(l.quantity_counted)) {
      setDrafts(({ [l.product]: _, ...rest }) => rest);
      return;
    }
    await count(l.product, v, "set");
  }

  async function removeLine(l: InventoryLine) {
    if (!confirm(`Убрать «${l.name}» из ведомости?`)) return;
    await clientApi(`${api}/remove-line/`, { method: "POST", body: { product: l.product } });
    setLines((ls) => ls.filter((x) => x.product !== l.product));
  }

  async function fill() {
    setBusy("fill");
    try {
      const r = await clientApi<InventoryDoc & { added: number }>(`${api}/fill/`, { method: "POST", body: { only_nonzero: true } });
      setLines(r.lines);
      setNotice({ kind: "ok", text: r.added ? `Добавлено позиций со склада: ${r.added}` : "Все товары склада уже в ведомости." });
    } finally {
      setBusy(null);
    }
  }

  async function post(confirmChanged = false) {
    setBusy("post");
    setError("");
    try {
      await clientApi(`${api}/post/`, { method: "POST", body: { confirm_changed: confirmChanged } });
      setChanges(null);
      toast.success(`Инвентаризация ${doc.number} проведена — остатки выровнены по факту`);
      router.refresh();
    } catch (e) {
      const err = e instanceof ApiError ? e : new ApiError(0, null);
      const data = (err.data ?? {}) as { code?: string; changes?: BookChange[] };
      if (data.code === "book_changed" && data.changes) setChanges(data.changes);
      else {
        setError(err.message);
        toast.error(errorText(err));
      }
      setBusy(null);
    }
  }

  async function remove() {
    if (!confirm(`Удалить инвентаризацию ${doc.number}? Подсчёт будет потерян.`)) return;
    await clientApi(api + "/", { method: "DELETE" });
    toast.next("success", `Инвентаризация ${doc.number} удалена`);
    router.push(`/b/${brand}/docs/inventories`);
    router.refresh();
  }

  const rows = useMemo(() => {
    const q = find.trim().toLowerCase();
    return lines
      .map((l) => {
        const book = n(l.quantity_book_now) ?? 0;
        const counted = n(l.quantity_counted);
        return { l, book, counted, diff: counted === null ? null : counted - book, moved: n(l.quantity_book) !== book };
      })
      .filter(({ l, counted, diff }) => {
        if (filter === "uncounted" && counted !== null) return false;
        if (filter === "diff" && (diff === null || diff === 0)) return false;
        return !q || l.sku.toLowerCase().includes(q) || l.name.toLowerCase().includes(q) || l.barcode.includes(q);
      });
  }, [lines, filter, find]);

  const all = lines.map((l) => ({ l, book: n(l.quantity_book_now) ?? 0, counted: n(l.quantity_counted) }));
  const countedN = all.filter((r) => r.counted !== null).length;
  const isFull = doc.mode === "full";
  // Что будет при проведении: в полной — непосчитанные с остатком станут нулём
  const effect = all.map((r) => (r.counted !== null ? r.counted - r.book : isFull ? -r.book : 0));
  const surplus = effect.reduce((s, d, i) => (d > 0 ? s + d * Number(all[i].l.price) : s), 0);
  const shortage = effect.reduce((s, d, i) => (d < 0 ? s - d * Number(all[i].l.price) : s), 0);
  const zeroed = isFull ? all.filter((r) => r.counted === null && r.book !== 0).length : 0;
  const pending = Object.keys(drafts).length > 0 || saving.size > 0;

  return (
    <>
      <section className="panel">
        <div className="panel-body inv-tools">
          <div style={{ flex: "1 1 380px" }}>
            <ProductPicker
              ref={picker}
              brand={brand}
              onPick={onPick}
              onCamera={onScan}
              onNotFound={(code) => setNotice({ kind: "warn", text: `Товар «${code}» не найден среди активных товаров бренда.` })}
              placeholder="Сканируйте товар или найдите по названию — каждый скан +1, «12*код» +12"
              autoFocus
            />
          </div>
          <button type="button" className="btn" onClick={fill} disabled={!!busy}>
            <ListPlus /> {busy === "fill" ? "Заполняем…" : "Добавить товары склада"}
          </button>
        </div>
        {notice && (
          <div className={`scan-notice ${notice.kind === "warn" ? "scan-warn" : "scan-ok"}`} role="status">
            {notice.text}
          </div>
        )}
        <div className="inv-bar">
          <div className="segmented" role="radiogroup" aria-label="Показать">
            {(
              [
                ["all", `Все · ${lines.length}`],
                ["uncounted", `Не посчитано · ${lines.length - countedN}`],
                ["diff", "Расхождения"],
              ] as [Filter, string][]
            ).map(([v, label]) => (
              <button key={v} type="button" role="radio" aria-checked={filter === v} onClick={() => setFilter(v)}>
                {label}
              </button>
            ))}
          </div>
          <input className="input inv-find" type="search" value={find} onChange={(e) => setFind(e.target.value)} placeholder="Найти в ведомости" aria-label="Найти в ведомости" />
          <div className="receive-progress">
            Посчитано <span className="num">{countedN}</span> из <span className="num">{lines.length}</span>
            <span className="inv-meter" aria-hidden>
              <span style={{ width: `${lines.length ? (countedN / lines.length) * 100 : 0}%` }} />
            </span>
          </div>
        </div>

        {lines.length === 0 ? (
          <p className="muted" style={{ padding: "4px 16px 16px", margin: 0 }}>
            Ведомость пуста. Сканируйте товары подряд — каждый появится строкой — или добавьте все товары склада кнопкой выше.
          </p>
        ) : (
          <div className="inv-scroll">
            <table className="table doc-lines">
              <thead>
                <tr>
                  <th>Артикул</th>
                  <th>Наименование</th>
                  <th className="r">Учёт</th>
                  <th className="r" style={{ width: 150 }}>
                    Факт
                  </th>
                  <th className="r">Разница</th>
                  <th>Ед.</th>
                  <th className="actions" aria-label="Убрать" />
                </tr>
              </thead>
              <tbody>
                {rows.map(({ l, book, counted, diff, moved }) => (
                  <tr
                    key={l.product}
                    ref={(el) => {
                      if (el) rowRefs.current.set(l.product, el);
                      else rowRefs.current.delete(l.product);
                    }}
                    className={[counted === null ? "" : diff === 0 ? "row-done" : "row-partial", flash?.id === l.product ? "row-flash" : ""].join(" ").trim() || undefined}
                  >
                    <td className="num">
                      {l.sku}
                      {l.barcode && <div className="faint" style={{ fontSize: 11.5 }}>{l.barcode}</div>}
                    </td>
                    <td>{l.name}</td>
                    <td className="r num">
                      {fmtNumber(book)}
                      {moved && (
                        <span className="cell-transit" title="Учётный остаток изменился после начала подсчёта">
                          было {fmtNumber(l.quantity_book)}
                        </span>
                      )}
                    </td>
                    <td className="r">
                      <input
                        key={flash?.id === l.product ? flash.n : 0}
                        className="input num qty-input"
                        inputMode="decimal"
                        placeholder="—"
                        value={drafts[l.product] ?? (l.quantity_counted === null ? "" : fmtNumber(l.quantity_counted).replace(/\s/g, ""))}
                        aria-label={`Факт: ${l.name}`}
                        aria-busy={saving.has(l.product)}
                        onChange={(e) => setDrafts((d) => ({ ...d, [l.product]: e.target.value }))}
                        onBlur={() => commit(l)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            commit(l).then(() => picker.current?.focus());
                          }
                        }}
                      />
                    </td>
                    <td className={`r num${diff ? (diff > 0 ? " text-ok" : " text-danger") : " faint"}`}>
                      {diff === null ? (isFull && book !== 0 ? <span className="text-danger" title="Не посчитано — при проведении станет нулём">−{fmtNumber(book)}</span> : "—") : diff === 0 ? "0" : `${diff > 0 ? "+" : "−"}${fmtNumber(Math.abs(diff))}`}
                    </td>
                    <td className="muted">{l.unit_display}</td>
                    <td className="actions">
                      <button type="button" className="btn btn-ghost icon-btn" aria-label={`Убрать ${l.name}`} onClick={() => removeLine(l)}>
                        <X />
                      </button>
                    </td>
                  </tr>
                ))}
                {rows.length === 0 && (
                  <tr>
                    <td colSpan={7} className="muted" style={{ textAlign: "center", padding: 20 }}>
                      Под фильтр ничего не подходит.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {error && (
        <div className="alert alert-error" role="alert" style={{ marginTop: 14 }}>
          {error}
        </div>
      )}

      <div className="form-actions sticky-actions inv-actions">
        {canDelete && (
          <button type="button" className="btn btn-ghost btn-danger" style={{ marginRight: "auto" }} onClick={remove} disabled={!!busy}>
            <Trash2 /> Удалить
          </button>
        )}
        <div className="inv-effect">
          {surplus > 0 && <span className="text-ok">Излишки на <span className="num">{fmtMoney(surplus)}</span></span>}
          {shortage > 0 && <span className="text-danger">Недостачи на <span className="num">{fmtMoney(shortage)}</span></span>}
          {zeroed > 0 && <span className="faint">не посчитано и будет обнулено: {zeroed} поз.</span>}
        </div>
        <button
          type="button"
          className="btn btn-primary"
          disabled={!!busy || pending || (!isFull && countedN === 0)}
          title={pending ? "Дождитесь сохранения подсчёта" : undefined}
          onClick={() => {
            const msg = isFull
              ? `Провести полную инвентаризацию? Остатки склада станут равны факту${zeroed ? `, ${zeroed} непосчитанных позиций обнулятся` : ""}.`
              : `Провести инвентаризацию? Изменятся остатки ${countedN} посчитанных позиций.`;
            if (confirm(msg)) post(false);
          }}
        >
          {busy === "post" ? "Проводим…" : "Провести"}
        </button>
      </div>

      <Modal open={!!changes} title="Учёт изменился во время подсчёта" onClose={() => setChanges(null)}>
        {changes && (
          <>
            <p className="modal-note">
              Пока шёл подсчёт, по этим товарам прошли другие документы (продажи, перемещения). Если факт посчитан уже после этих движений — проводите:
              расхождение будет рассчитано от текущего учёта. Если считали раньше — пересчитайте эти позиции.
            </p>
            <div className="table-wrap" style={{ maxHeight: 300, overflowY: "auto" }}>
              <table className="table">
                <thead>
                  <tr>
                    <th>Товар</th>
                    <th className="r">Было в учёте</th>
                    <th className="r">Сейчас</th>
                  </tr>
                </thead>
                <tbody>
                  {changes.map((c) => (
                    <tr key={c.product_id}>
                      <td>
                        <span className="num">{c.sku}</span> {c.name}
                      </td>
                      <td className="r num">{fmtNumber(c.was)}</td>
                      <td className="r num">{fmtNumber(c.now)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="form-actions">
              <button type="button" className="btn btn-ghost" onClick={() => setChanges(null)}>
                Вернуться к подсчёту
              </button>
              <button type="button" className="btn btn-primary" disabled={!!busy} onClick={() => post(true)}>
                {busy === "post" ? "Проводим…" : "Провести от текущего учёта"}
              </button>
            </div>
          </>
        )}
      </Modal>
    </>
  );
}
