"use client";

import { Check, RotateCcw, ScanBarcode, Undo2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { ApiError, clientApi } from "@/lib/client-api";
import { fmtNumber } from "@/lib/format";
import { parseQtyCode, useBarcodeScanner } from "@/lib/scanner";
import type { Shortage, TransferDoc } from "@/lib/types";
import { errorText, toast } from "@/lib/toast";
import CameraScanButton from "@/components/CameraScanButton";

type Mode = "manual" | "scan";

const num = (v: string) => Number((v ?? "").replace(",", ".").replace(/\s/g, ""));
const str = (n: number) => String(+n.toFixed(3));

export default function TransferActions({
  brand,
  doc,
  mode,
  canCancelShipment,
  isAdmin,
}: {
  brand: string;
  doc: TransferDoc;
  mode: "receive" | "received";
  canCancelShipment: boolean;
  isAdmin: boolean;
}) {
  const router = useRouter();
  const sentOf = (pid: number) => num(doc.lines.find((l) => l.product === pid)?.quantity ?? "0");
  const asSent = () => Object.fromEntries(doc.lines.map((l) => [l.product, str(num(l.quantity))]));
  const zeros = () => Object.fromEntries(doc.lines.map((l) => [l.product, "0"]));

  const [how, setHow] = useState<Mode>("manual");
  const [qty, setQty] = useState<Record<number, string>>(asSent);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<{ message: string; shortages: Shortage[] } | null>(null);
  const [notice, setNotice] = useState<{ kind: "ok" | "warn"; text: string } | null>(null);
  const [flash, setFlash] = useState<{ id: number; n: number } | null>(null);
  const scanInput = useRef<HTMLInputElement>(null);
  const rowRefs = useRef(new Map<number, HTMLTableRowElement>());
  const api = `/b/${brand}/transfers/${doc.id}`;

  useEffect(() => {
    if (!flash) return;
    rowRefs.current.get(flash.id)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    const t = setTimeout(() => setFlash(null), 1200);
    return () => clearTimeout(t);
  }, [flash]);

  function switchMode(m: Mode) {
    if (m === how) return;
    const touched = doc.lines.some((l) => num(qty[l.product]) !== (how === "manual" ? num(l.quantity) : 0));
    if (touched && !confirm(m === "scan" ? "Начать подсчёт сканированием с нуля? Введённые значения сбросятся." : "Заполнить принятое как отправлено? Отсканированное сбросится."))
      return;
    setHow(m);
    setQty(m === "scan" ? zeros() : asSent());
    setNotice(null);
    if (m === "scan") setTimeout(() => scanInput.current?.focus(), 0);
  }

  function onScan(raw: string) {
    const { qty: add, code } = parseQtyCode(raw);
    if (!code) return;
    const lc = code.toLowerCase();
    const line = doc.lines.find((l) => l.barcode === code || l.sku.toLowerCase() === lc);
    if (!line) {
      setNotice({ kind: "warn", text: `«${code}» — этого товара нет в перемещении. Отложите его отдельно и сообщите отправителю.` });
      return;
    }
    if (how === "manual") {
      // Скан в ручном режиме — переходим в подсчёт сканированием
      setHow("scan");
      setQty({ ...zeros(), [line.product]: str(Math.min(add, num(line.quantity))) });
    } else {
      const cur = num(qty[line.product]);
      const sent = num(line.quantity);
      if (cur + add > sent) {
        setQty((q) => ({ ...q, [line.product]: str(sent) }));
        setNotice({ kind: "warn", text: `${line.sku} ${line.name}: отсканировано больше, чем отправлено (${fmtNumber(sent)}). Лишнее не учтено — проверьте товар.` });
        setFlash((f) => ({ id: line.product, n: (f?.n ?? 0) + 1 }));
        return;
      }
      setQty((q) => ({ ...q, [line.product]: str(cur + add) }));
    }
    setNotice({ kind: "ok", text: `${line.sku} ${line.name} — ${add > 1 ? `+${fmtNumber(add)}` : "+1"}` });
    setFlash((f) => ({ id: line.product, n: (f?.n ?? 0) + 1 }));
  }

  useBarcodeScanner(onScan);

  async function run(what: string, path: string, body?: unknown, ask?: string) {
    if (ask && !confirm(ask)) return;
    setBusy(what);
    setError(null);
    try {
      await clientApi(`${api}/${path}/`, { method: "POST", body });
      const DONE: Record<string, string> = {
        receive: `Перемещение ${doc.number} принято на «${doc.destination_name}»`,
        "cancel-shipment": `Отправка ${doc.number} отменена — товар вернулся на «${doc.source_name}»`,
        "cancel-receipt": `Приёмка ${doc.number} отменена — перемещение снова в пути`,
      };
      toast.success(DONE[path] ?? "Готово");
      router.refresh();
    } catch (err) {
      const e = err instanceof ApiError ? err : new ApiError(0, null);
      toast.error(errorText(e));
      setError({ message: e.message, shortages: ((e.data ?? {}) as { shortages?: Shortage[] }).shortages ?? [] });
    } finally {
      setBusy(null);
    }
  }

  const errorBox = error && (
    <div className="alert alert-error" role="alert" style={{ marginBottom: 14 }}>
      {error.shortages.length ? "Отменить нельзя: часть товара у получателя уже израсходована." : error.message}
      {error.shortages.length > 0 && (
        <ul className="shortage-list">
          {error.shortages.map((s) => (
            <li key={s.product_id}>
              <span className="num">{s.sku}</span> {s.name} — на «{s.location}» осталось <span className="num">{fmtNumber(s.available)}</span>, а отмена уберёт{" "}
              <span className="num">{fmtNumber(s.required)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );

  if (mode === "received") {
    return (
      <>
        {errorBox}
        <button
          type="button"
          className="btn"
          disabled={!!busy}
          onClick={() =>
            run("cancel-receipt", "cancel-receipt", undefined, `Отменить приёмку ${doc.number}? Товар уберётся с «${doc.destination_name}», перемещение снова будет «в пути».`)
          }
        >
          <Undo2 /> {busy ? "Отменяем…" : "Отменить приёмку"}
        </button>
      </>
    );
  }

  const rows = doc.lines.map((l) => {
    const q = num(qty[l.product]);
    const sent = num(l.quantity);
    return { l, q, sent, bad: !Number.isFinite(q) || q < 0 || q > sent, diff: Number.isFinite(q) ? sent - q : 0 };
  });
  const invalid = rows.some((r) => r.bad);
  const sentTotal = rows.reduce((s, r) => s + r.sent, 0);
  const gotTotal = rows.reduce((s, r) => s + (Number.isFinite(r.q) ? r.q : 0), 0);
  const fullLines = rows.filter((r) => r.q === r.sent).length;
  const diffTotal = sentTotal - gotTotal;

  return (
    <>
      {errorBox}
      <section className="panel">
        <div className="panel-head receive-head">
          <h2>Приёмка на «{doc.destination_name}»</h2>
          <div className="segmented" role="radiogroup" aria-label="Способ приёмки">
            <button type="button" role="radio" aria-checked={how === "manual"} onClick={() => switchMode("manual")}>
              Вручную
            </button>
            <button type="button" role="radio" aria-checked={how === "scan"} onClick={() => switchMode("scan")}>
              <ScanBarcode /> Сканированием
            </button>
          </div>
        </div>

        <div className="panel-body receive-bar">
          {how === "scan" ? (
            <>
              <label className="search receive-scan">
                <ScanBarcode aria-hidden />
                <input
                  ref={scanInput}
                  className="input"
                  autoFocus
                  placeholder="Сканируйте товары по одному или введите «12*код»"
                  aria-label="Сканирование принятого товара"
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      onScan(e.currentTarget.value);
                      e.currentTarget.value = "";
                    }
                  }}
                />
                <CameraScanButton onCode={onScan} />
              </label>
              <div className="receive-progress" aria-live="polite">
                <span className="num">{fmtNumber(gotTotal)}</span> из <span className="num">{fmtNumber(sentTotal)}</span> ед. · позиций полностью{" "}
                <span className="num">
                  {fullLines}/{rows.length}
                </span>
              </div>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => confirm("Сбросить подсчёт и начать заново?") && setQty(zeros())}>
                <RotateCcw /> Заново
              </button>
            </>
          ) : (
            <p className="muted" style={{ margin: 0, fontSize: 14 }}>
              Принятое заполнено как отправлено — исправьте строки, где пришло меньше. Можно сразу начать сканировать: подсчёт переключится на сканирование.
            </p>
          )}
        </div>
        {notice && (
          <div className={`scan-notice ${notice.kind === "warn" ? "scan-warn" : "scan-ok"}`} role="status">
            {notice.text}
          </div>
        )}

        <div className="lines-scroll">
<table className="table doc-lines">
          <thead>
            <tr>
              <th style={{ width: 40 }}>№</th>
              <th>Артикул</th>
              <th>Наименование</th>
              <th className="r">Отправлено</th>
              <th className="r" style={{ width: 150 }}>
                Принято
              </th>
              <th className="r">Расхождение</th>
              <th>Ед.</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ l, q, sent, bad, diff }, i) => {
              const state = how === "scan" ? (q === sent ? "row-done" : q > 0 ? "row-partial" : "") : diff > 0 ? "row-short" : "";
              return (
                <tr
                  key={l.product}
                  ref={(el) => {
                    if (el) rowRefs.current.set(l.product, el);
                    else rowRefs.current.delete(l.product);
                  }}
                  className={[state, flash?.id === l.product ? "row-flash" : ""].join(" ").trim() || undefined}
                >
                  <td className="num faint">{i + 1}</td>
                  <td className="num">
                    {l.sku}
                    {l.barcode && <div className="faint" style={{ fontSize: 11.5 }}>{l.barcode}</div>}
                  </td>
                  <td>{l.name}</td>
                  <td className="r num">{fmtNumber(sent)}</td>
                  <td className="r">
                    <input
                      key={flash?.id === l.product ? flash.n : 0}
                      className="input num qty-input"
                      inputMode="decimal"
                      value={qty[l.product] ?? ""}
                      aria-invalid={bad}
                      aria-label={`Принято: ${l.name}`}
                      onChange={(e) => setQty((m) => ({ ...m, [l.product]: e.target.value }))}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          scanInput.current?.focus();
                        }
                      }}
                    />
                  </td>
                  <td className={`r num${diff > 0 ? " text-danger" : " faint"}`}>{diff > 0 ? `−${fmtNumber(diff)}` : "—"}</td>
                  <td className="muted">{l.unit_display}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
</div>
      </section>

      <div className="form-actions sticky-actions">
        {canCancelShipment && (
          <button
            type="button"
            className="btn btn-ghost"
            style={{ marginRight: "auto" }}
            disabled={!!busy}
            onClick={() =>
              run("cancel", "cancel-shipment", undefined, `Отменить отправку ${doc.number}? Товар вернётся на «${doc.source_name}», перемещение станет черновиком.`)
            }
          >
            <Undo2 /> {busy === "cancel" ? "Отменяем…" : "Отменить отправку"}
          </button>
        )}
        {diffTotal > 0 && !invalid && (
          <span className="text-danger" style={{ alignSelf: "center", fontSize: 14 }}>
            Недостача: <span className="num">{fmtNumber(diffTotal)}</span>
          </span>
        )}
        <button
          type="button"
          className="btn btn-primary"
          disabled={!!busy || invalid}
          onClick={() =>
            run(
              "receive",
              "receive",
              { lines: rows.map(({ l, q }) => ({ product: l.product, quantity_received: String(q) })) },
              diffTotal > 0 ? `Принять с недостачей ${fmtNumber(diffTotal)}? Отменить приёмку сможет только администратор.` : undefined,
            )
          }
        >
          <Check /> {busy === "receive" ? "Принимаем…" : "Принять"}
        </button>
      </div>
      {!isAdmin && (
        <p className="faint" style={{ fontSize: 13, margin: "8px 0 0" }}>
          Проверьте количество перед приёмкой: отменить её сможет только администратор.
        </p>
      )}
    </>
  );
}
