"use client";

import { Minus, Plus, Printer, RotateCcw, Search, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { ApiError, clientApi } from "@/lib/client-api";
import { fmtDateTime, fmtMoney, fmtNumber } from "@/lib/format";
import { parseQtyCode, useBarcodeScanner } from "@/lib/scanner";
import type { Location, PaymentMethod, Sale, Shortage, StockMatrix, StockRow } from "@/lib/types";
import { DISCOUNT_REASONS, PAYMENT_LABEL } from "@/lib/types";
import { lastStoreKey } from "../StorePicker";
import { errorText, toast } from "@/lib/toast";
import CameraScanButton from "@/components/CameraScanButton";
import { cameraPanel } from "@/lib/camera-scan";

type CartLine = {
  product: number;
  sku: string;
  name: string;
  unit: string;
  unit_display: string;
  price: string;
  qty: string;
  discount: string;
  here: number; // остаток на этой точке на момент добавления
};

const WHOLE = new Set(["pcs", "pack", "set"]);
const num = (v: string) => Number((v || "0").replace(",", ".").replace(/\s/g, "")) || 0;
const cartKey = (brand: string, store: number) => `pos-cart:${brand}:${store}`;

export default function PosScreen({
  brand,
  store,
  stores,
  locations,
  isAdmin,
  seller,
}: {
  brand: string;
  store: Location;
  stores: Location[];
  locations: Location[];
  isAdmin: boolean;
  seller: string;
}) {
  const [cart, setCart] = useState<CartLine[]>([]);
  const [payment, setPayment] = useState<PaymentMethod>("cash");
  const [split, setSplit] = useState(false);
  const [parts, setParts] = useState<Record<PaymentMethod, string>>({ cash: "", card: "", transfer: "", other: "" });
  const [orderDisc, setOrderDisc] = useState("");
  const [discUnit, setDiscUnit] = useState<"rub" | "pct">("rub");
  const [reason, setReason] = useState("");
  const [cash, setCash] = useState("");
  const [comment, setComment] = useState("");
  const [q, setQ] = useState("");
  const [results, setResults] = useState<StockRow[]>([]);
  const [active, setActive] = useState(0);
  const [open, setOpen] = useState(false);
  const [notice, setNotice] = useState<{ kind: "ok" | "warn"; text: string } | null>(null);
  const [error, setError] = useState<{ message: string; shortages: Shortage[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ sale: Sale; change: number } | null>(null);
  const [flash, setFlash] = useState<{ id: number; n: number } | null>(null);
  const search = useRef<HTMLInputElement>(null);
  const reqId = useRef(0);
  const restored = useRef(false);
  const locName = useMemo(() => new Map(locations.map((l) => [String(l.id), l.name])), [locations]);

  // Точку и корзину помним на устройстве: случайная перезагрузка не теряет чек
  useEffect(() => {
    try {
      localStorage.setItem(lastStoreKey(brand), String(store.id));
      const saved = localStorage.getItem(cartKey(brand, store.id));
      if (saved) setCart(JSON.parse(saved));
    } catch {
      /* без хранилища — просто без восстановления */
    }
    restored.current = true;
  }, [brand, store.id]);
  useEffect(() => {
    if (!restored.current) return;
    try {
      if (cart.length) localStorage.setItem(cartKey(brand, store.id), JSON.stringify(cart));
      else localStorage.removeItem(cartKey(brand, store.id));
    } catch {
      /* ignore */
    }
  }, [cart, brand, store.id]);

  useEffect(() => {
    if (!flash) return;
    const t = setTimeout(() => setFlash(null), 1200);
    return () => clearTimeout(t);
  }, [flash]);

  // Поиск: остатки здесь и на других складах
  useEffect(() => {
    const term = parseQtyCode(q).code;
    if (!term) {
      setResults([]);
      return;
    }
    const id = ++reqId.current;
    const t = setTimeout(async () => {
      const m = await clientApi<StockMatrix>(`/b/${brand}/stock/?search=${encodeURIComponent(term)}&page_size=8`);
      if (id === reqId.current) {
        setResults(m.results);
        setActive(0);
        setOpen(true);
      }
    }, 160);
    return () => clearTimeout(t);
  }, [q, brand]);

  function hereOf(r: StockRow) {
    return num(r.stocks[String(store.id)]?.quantity ?? "0");
  }

  function add(r: StockRow, qty = 1) {
    setDone(null);
    setError(null);
    const here = hereOf(r);
    setCart((c) => {
      const i = c.findIndex((l) => l.product === r.id);
      if (i >= 0) {
        const next = [...c];
        next[i] = { ...next[i], qty: String(+(num(next[i].qty) + qty).toFixed(3)), here };
        return next;
      }
      return [...c, { product: r.id, sku: r.sku, name: r.name, unit: r.unit ?? "pcs", unit_display: r.unit_display, price: r.price, qty: String(qty), discount: "", here }];
    });
    setFlash((f) => ({ id: r.id, n: (f?.n ?? 0) + 1 }));
    const inCart = (cart.find((l) => l.product === r.id) ? num(cart.find((l) => l.product === r.id)!.qty) : 0) + qty;
    setNotice(
      inCart > here
        ? { kind: "warn", text: `${r.name}: на точке ${fmtNumber(here)} ${r.unit_display}, в чеке ${fmtNumber(inCart)}${otherStock(r)}` }
        : { kind: "ok", text: `${r.name} — ${fmtMoney(r.price)}` },
    );
    setQ("");
    setResults([]);
    setOpen(false);
    if (!cameraPanel.open) search.current?.focus();
  }

  function otherStock(r: StockRow) {
    const others = Object.entries(r.stocks)
      .filter(([loc, c]) => loc !== String(store.id) && num(c.quantity) > 0)
      .map(([loc, c]) => `${locName.get(loc) ?? "склад"} — ${fmtNumber(c.quantity)}`);
    return others.length ? `. Есть: ${others.join(", ")}` : ". На других складах тоже нет";
  }

  async function scan(raw: string) {
    const { qty, code } = parseQtyCode(raw);
    if (!code) return;
    const m = await clientApi<StockMatrix>(`/b/${brand}/stock/?search=${encodeURIComponent(code)}&page_size=8`);
    const lc = code.toLowerCase();
    const exact = m.results.find((r) => r.barcode === code || r.sku.toLowerCase() === lc);
    if (exact) return add(exact, qty);
    setNotice({ kind: "warn", text: `Товар «${code}» не найден среди активных товаров.` });
  }
  useBarcodeScanner((code) => scan(code));

  function onSearchKey(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((a) => Math.min(a + 1, results.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => Math.max(a - 1, 0));
    } else if (e.key === "Escape") {
      setOpen(false);
    } else if (e.key === "Enter") {
      e.preventDefault();
      const { qty, code } = parseQtyCode(q);
      const lc = code.toLowerCase();
      const exact = results.find((r) => r.barcode === code || r.sku.toLowerCase() === lc);
      if (exact) add(exact, qty);
      else if (open && results[active]) add(results[active], qty);
      else if (code) scan(q);
    }
  }

  function setLine(id: number, patch: Partial<CartLine>) {
    setCart((c) => c.map((l) => (l.product === id ? { ...l, ...patch } : l)));
    setError(null);
  }

  const lines = cart.map((l) => {
    const qn = num(l.qty);
    const gross = Math.round(num(l.price) * qn * 100) / 100;
    const disc = Math.min(num(l.discount), gross);
    return { l, qn, gross, disc, sum: gross - disc, short: qn > l.here };
  });
  const round2 = (v: number) => Math.round(v * 100) / 100;
  const subtotal = lines.reduce((s, x) => s + x.gross, 0);
  const lineDiscount = lines.reduce((s, x) => s + x.disc, 0);
  const afterLines = round2(subtotal - lineDiscount);
  const orderDiscount = Math.min(afterLines, round2(discUnit === "pct" ? (afterLines * Math.min(100, num(orderDisc))) / 100 : num(orderDisc)));
  const discount = round2(lineDiscount + orderDiscount);
  const total = round2(subtotal - discount);
  const needReason = discount > 0 && !reason.trim();

  // Оплата: один способ на всю сумму или несколько частей
  const methods = Object.keys(PAYMENT_LABEL) as PaymentMethod[];
  const splitSum = round2(methods.reduce((s, m) => s + num(parts[m]), 0));
  const splitLeft = round2(total - splitSum);
  const cashPart = split ? num(parts.cash) : payment === "cash" ? total : 0;
  const received = num(cash);
  const change = cashPart > 0 && received > 0 ? round2(received - cashPart) : 0;
  const cashShort = cashPart > 0 && received > 0 && received < cashPart;
  const invalid =
    lines.some((x) => x.qn <= 0 || (WHOLE.has(x.l.unit) && !Number.isInteger(x.qn)) || num(x.l.discount) > x.gross) ||
    num(orderDisc) < 0 ||
    (split && splitLeft !== 0);

  async function checkout() {
    if (!cart.length || busy) return;
    setBusy(true);
    setError(null);
    try {
      const sale = await clientApi<Sale>(`/b/${brand}/sales/`, {
        method: "POST",
        body: {
          location: store.id,
          ...(split
            ? { payments: methods.filter((m) => num(parts[m]) > 0).map((m) => ({ method: m, amount: num(parts[m]).toFixed(2) })) }
            : { payment_method: payment }),
          order_discount: orderDiscount.toFixed(2),
          discount_reason: reason,
          comment,
          lines: lines.map(({ l, qn, disc }) => ({
            product: l.product,
            quantity: String(qn),
            discount: disc.toFixed(2),
            ...(isAdmin ? { price: num(l.price).toFixed(2) } : {}),
          })),
        },
      });
      setDone({ sale, change: Math.max(0, change) });
      toast.success(`Продажа ${sale.number} проведена: ${fmtMoney(sale.total)}${change > 0 ? `, сдача ${fmtMoney(change)}` : ""}`);
      setCart([]);
      setCash("");
      setComment("");
      setOrderDisc("");
      setReason("");
      setSplit(false);
      setParts({ cash: "", card: "", transfer: "", other: "" });
      setNotice(null);
    } catch (e) {
      const err = e instanceof ApiError ? e : new ApiError(0, null);
      setError({ message: err.message, shortages: ((err.data ?? {}) as { shortages?: Shortage[] }).shortages ?? [] });
      toast.error(errorText(err));
    } finally {
      setBusy(false);
      search.current?.focus();
    }
  }

  function newSale() {
    setDone(null);
    search.current?.focus();
  }

  // F9 — пробить, Esc на экране итога — новая продажа
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.key === "F9") {
        e.preventDefault();
        if (!needReason && !invalid && !cashShort) checkout();
      }
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  });

  return (
    <div className="pos">
      <div className="pos-head">
        <div>
          <span className="label">Продажа · {seller}</span>
          <h1>{store.name}</h1>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          {stores.length > 1 && (
            <Link className="btn btn-ghost" href={`/b/${brand}/pos?choose=1`}>
              Другая точка
            </Link>
          )}
          <Link className="btn btn-ghost" href={`/b/${brand}/sales?location=${store.id}`}>
            Продажи точки
          </Link>
        </div>
      </div>

      <div className="pos-grid">
        <section className="panel pos-cart">
          <div className="panel-body" style={{ paddingBottom: 10 }}>
            <div className="picker">
              <div className="search">
                <Search aria-hidden />
                <input
                  ref={search}
                  className="input pos-search"
                  value={q}
                  autoFocus
                  placeholder="Сканируйте товар или найдите по названию, артикулу — «3*код» добавит 3"
                  onChange={(e) => setQ(e.target.value)}
                  onKeyDown={onSearchKey}
                  onBlur={() => setTimeout(() => setOpen(false), 150)}
                  onFocus={() => results.length && setOpen(true)}
                  aria-label="Поиск товара"
                />
                <CameraScanButton onCode={scan} />
              </div>
              {open && parseQtyCode(q).code && (
                <ul className="picker-list pos-results" role="listbox">
                  {results.length === 0 ? (
                    <li className="picker-empty">Ничего не найдено</li>
                  ) : (
                    results.map((r, i) => {
                      const here = hereOf(r);
                      return (
                        <li
                          key={r.id}
                          role="option"
                          aria-selected={i === active}
                          onMouseDown={(e) => {
                            e.preventDefault();
                            add(r, parseQtyCode(q).qty);
                          }}
                          onMouseEnter={() => setActive(i)}
                        >
                          <span className="num">{r.sku}</span>
                          <span className="picker-name">
                            {r.name}
                            {here <= 0 && <span className="pos-elsewhere">{otherStock(r).replace(/^\. /, "")}</span>}
                          </span>
                          <span className={`num ${here > 0 ? "text-ok" : "text-danger"}`}>
                            здесь {fmtNumber(here)} {r.unit_display}
                          </span>
                          <span className="num">{fmtMoney(r.price)}</span>
                        </li>
                      );
                    })
                  )}
                </ul>
              )}
            </div>
            {notice && (
              <div className={`scan-notice ${notice.kind === "warn" ? "scan-warn" : "scan-ok"}`} role="status" style={{ margin: "8px 0 0" }}>
                {notice.text}
              </div>
            )}
          </div>

          {cart.length === 0 ? (
            <div className="empty" style={{ paddingTop: 28 }}>
              <h3>Чек пуст</h3>
              <p>Сканируйте товары подряд — каждый добавится строкой, повторный скан прибавит единицу.</p>
            </div>
          ) : (
            <table className="table doc-lines pos-lines">
              <thead>
                <tr>
                  <th>Товар</th>
                  <th className="r">Цена</th>
                  <th className="r">Количество</th>
                  <th className="r">Скидка</th>
                  <th className="r">Сумма</th>
                  <th className="actions" aria-label="Убрать" />
                </tr>
              </thead>
              <tbody>
                {lines.map(({ l, qn, sum, short }) => (
                  <tr key={l.product} className={[short ? "row-short" : "", flash?.id === l.product ? "row-flash" : ""].join(" ").trim() || undefined}>
                    <td>
                      {l.name}
                      <div className="faint" style={{ fontSize: 12.5 }}>
                        <span className="num">{l.sku}</span>
                        {short && <span className="text-danger"> · на точке {fmtNumber(l.here)}</span>}
                      </div>
                    </td>
                    <td className="r" data-label="Цена">
                      {isAdmin ? (
                        <input
                          className="input num qty-input"
                          style={{ width: 100 }}
                          inputMode="decimal"
                          value={l.price}
                          aria-label={`Цена: ${l.name}`}
                          onChange={(e) => setLine(l.product, { price: e.target.value })}
                        />
                      ) : (
                        <span className="num">{fmtMoney(l.price)}</span>
                      )}
                    </td>
                    <td className="r">
                      <div className="stepper">
                        <button type="button" aria-label="Меньше" onClick={() => setLine(l.product, { qty: String(Math.max(WHOLE.has(l.unit) ? 1 : 0.001, +(qn - 1).toFixed(3))) })}>
                          <Minus />
                        </button>
                        <input
                          className="input num"
                          inputMode={WHOLE.has(l.unit) ? "numeric" : "decimal"}
                          value={l.qty}
                          aria-label={`Количество: ${l.name}`}
                          aria-invalid={qn <= 0 || (WHOLE.has(l.unit) && !Number.isInteger(qn))}
                          onChange={(e) => setLine(l.product, { qty: e.target.value })}
                          onKeyDown={(e) => e.key === "Enter" && search.current?.focus()}
                        />
                        <button type="button" aria-label="Больше" onClick={() => setLine(l.product, { qty: String(+(qn + 1).toFixed(3)) })}>
                          <Plus />
                        </button>
                      </div>
                      <div className="faint" style={{ fontSize: 12 }}>{l.unit_display}</div>
                    </td>
                    <td className="r" data-label="Скидка, ₽">
                      <input
                        className="input num qty-input"
                        style={{ width: 96 }}
                        inputMode="decimal"
                        placeholder="0"
                        value={l.discount}
                        aria-label={`Скидка: ${l.name}`}
                        onChange={(e) => setLine(l.product, { discount: e.target.value })}
                        onKeyDown={(e) => e.key === "Enter" && search.current?.focus()}
                      />
                    </td>
                    <td className="r num" style={{ fontWeight: 600 }}>
                      {fmtMoney(sum)}
                    </td>
                    <td className="actions">
                      <button type="button" className="btn btn-ghost icon-btn" aria-label={`Убрать ${l.name}`} onClick={() => setCart((c) => c.filter((x) => x.product !== l.product))}>
                        <X />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>

        <aside className="pos-side">
          {done ? (
            <section className="panel pos-done" aria-live="polite">
              <div className="panel-body">
                <span className="label">Продажа проведена</span>
                <div className="pos-total num">{fmtMoney(done.sale.total)}</div>
                <div className="muted">
                  <span className="num">{done.sale.number}</span> · {done.sale.payment_method_display} · {fmtDateTime(done.sale.date)}
                </div>
                {done.sale.payments.length > 1 && (
                  <div className="pay-split" style={{ marginTop: 8 }}>
                    {done.sale.payments.map((x) => (
                      <span key={x.method}>
                        {x.method_display} <span className="num">{fmtMoney(x.amount)}</span>
                      </span>
                    ))}
                  </div>
                )}
                {done.change > 0 && (
                  <div className="pos-change">
                    Сдача <span className="num">{fmtMoney(done.change)}</span>
                  </div>
                )}
                <div className="pos-done-actions">
                  <button type="button" className="btn btn-primary" onClick={newSale} autoFocus>
                    Новая продажа
                  </button>
                  <button type="button" className="btn" onClick={() => window.print()}>
                    <Printer /> Печать чека
                  </button>
                  <Link className="btn btn-ghost" href={`/b/${brand}/sales/${done.sale.id}`}>
                    Открыть
                  </Link>
                </div>
              </div>
            </section>
          ) : (
            <section className="panel">
              <div className="panel-body pos-summary">
                <dl>
                  <div>
                    <dt>Позиций</dt>
                    <dd className="num">{cart.length}</dd>
                  </div>
                  <div>
                    <dt>Сумма</dt>
                    <dd className="num">{fmtMoney(subtotal)}</dd>
                  </div>
                  {lineDiscount > 0 && (
                    <div>
                      <dt>Скидки в строках</dt>
                      <dd className="num text-ok">−{fmtMoney(lineDiscount)}</dd>
                    </div>
                  )}
                  {orderDiscount > 0 && (
                    <div>
                      <dt>Скидка на чек</dt>
                      <dd className="num text-ok">−{fmtMoney(orderDiscount)}</dd>
                    </div>
                  )}
                </dl>

                <div className="field" style={{ marginTop: 10 }}>
                  <span>Скидка на весь чек</span>
                  <div className="input-unit">
                    <input
                      className="input num"
                      inputMode="decimal"
                      placeholder="0"
                      value={orderDisc}
                      aria-label="Скидка на чек"
                      onChange={(e) => setOrderDisc(e.target.value)}
                    />
                    <div className="segmented" role="radiogroup" aria-label="Единица скидки">
                      <button type="button" role="radio" aria-checked={discUnit === "rub"} onClick={() => setDiscUnit("rub")}>
                        руб.
                      </button>
                      <button type="button" role="radio" aria-checked={discUnit === "pct"} onClick={() => setDiscUnit("pct")}>
                        %
                      </button>
                    </div>
                  </div>
                </div>
                {discount > 0 && (
                  <div className="field" style={{ marginTop: 10 }}>
                    <span>
                      Причина скидки <span style={{ color: "var(--accent)" }}>*</span>
                    </span>
                    <input className="input" value={reason} aria-invalid={needReason} placeholder="Обязательно при любой скидке" onChange={(e) => setReason(e.target.value)} />
                    <div className="chips">
                      {DISCOUNT_REASONS.map((r) => (
                        <button key={r} type="button" className={reason === r ? "is-on" : undefined} onClick={() => setReason(r)}>
                          {r}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                <div className="label" style={{ marginTop: 6 }}>
                  К оплате
                </div>
                <div className="pos-total num">{fmtMoney(total)}</div>

                {!split ? (
                  <div className="pos-pay" role="radiogroup" aria-label="Способ оплаты">
                    {methods.map((m) => (
                      <button key={m} type="button" role="radio" aria-checked={payment === m} onClick={() => setPayment(m)}>
                        {PAYMENT_LABEL[m]}
                      </button>
                    ))}
                  </div>
                ) : (
                  <div className="pos-split">
                    {methods.map((m) => (
                      <div key={m} className="pos-split-row">
                        <span>{PAYMENT_LABEL[m]}</span>
                        <input
                          className="input num"
                          inputMode="decimal"
                          placeholder="0"
                          value={parts[m]}
                          aria-label={`Оплата: ${PAYMENT_LABEL[m]}`}
                          onChange={(e) => setParts((p) => ({ ...p, [m]: e.target.value }))}
                        />
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          title="Записать сюда остаток"
                          disabled={splitLeft <= 0}
                          onClick={() => setParts((p) => ({ ...p, [m]: String(round2(num(p[m]) + splitLeft)) }))}
                        >
                          остаток
                        </button>
                      </div>
                    ))}
                    <div className={`pos-split-left${splitLeft === 0 ? " text-ok" : " text-danger"}`}>
                      {splitLeft === 0 ? "Оплата распределена" : splitLeft > 0 ? `Осталось распределить ${fmtMoney(splitLeft)}` : `Лишнее ${fmtMoney(-splitLeft)}`}
                    </div>
                  </div>
                )}
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  style={{ alignSelf: "flex-start", marginTop: 6 }}
                  onClick={() => {
                    setSplit((v) => !v);
                    setParts({ cash: "", card: "", transfer: "", other: "" });
                  }}
                >
                  {split ? "Одним способом" : "Разделить оплату"}
                </button>

                {cashPart > 0 && (
                  <label className="field" style={{ marginTop: 10 }}>
                    <span>{split ? "Получено наличными" : "Получено от покупателя"}</span>
                    <input className="input num" inputMode="decimal" value={cash} placeholder={fmtMoney(cashPart)} onChange={(e) => setCash(e.target.value)} />
                    {received > 0 && (
                      <small className={cashShort ? "text-danger" : undefined}>
                        {cashShort ? `Не хватает ${fmtMoney(cashPart - received)}` : `Сдача ${fmtMoney(change)}`}
                      </small>
                    )}
                  </label>
                )}
                <label className="field" style={{ marginTop: 10 }}>
                  <span>Комментарий</span>
                  <input className="input" value={comment} onChange={(e) => setComment(e.target.value)} />
                </label>

                {error && (
                  <div className="alert alert-error" role="alert" style={{ marginTop: 12 }}>
                    {error.shortages.length ? "Не хватает товара на точке — продажа не проведена." : error.message}
                    {error.shortages.length > 0 && (
                      <ul className="shortage-list">
                        {error.shortages.map((s) => (
                          <li key={s.product_id}>
                            {s.name}: есть <span className="num">{fmtNumber(s.available)}</span>, в чеке <span className="num">{fmtNumber(s.required)}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}

                <button type="button" className="btn btn-primary pos-checkout" disabled={!cart.length || busy || invalid || cashShort || needReason} onClick={checkout}>
                  {busy ? "Проводим…" : "Пробить продажу"}
                  <span className="pos-key">F9</span>
                </button>
                {cart.length > 0 && (
                  <button type="button" className="btn btn-ghost btn-sm" style={{ marginTop: 8, alignSelf: "center" }} onClick={() => confirm("Очистить чек?") && setCart([])}>
                    <RotateCcw /> Очистить чек
                  </button>
                )}
              </div>
            </section>
          )}
        </aside>
      </div>

      {done && <Receipt sale={done.sale} storeName={store.name} seller={seller} change={done.change} />}
    </div>
  );
}

/** Чек для печати (виден только при печати). */
function Receipt({ sale, storeName, seller, change }: { sale: Sale; storeName: string; seller: string; change: number }) {
  return (
    <div className="print-receipt" aria-hidden>
      <div className="pr-center">{storeName}</div>
      <div className="pr-center">Товарный чек {sale.number}</div>
      <div className="pr-center">{fmtDateTime(sale.date)}</div>
      <hr />
      {sale.lines.map((l) => (
        <div key={l.product} className="pr-line">
          <div>{l.name}</div>
          <div className="pr-row">
            <span>
              {fmtNumber(l.quantity)} × {fmtMoney(l.price)}
              {Number(l.discount) > 0 && ` − ${fmtMoney(l.discount)}`}
            </span>
            <span>{fmtMoney(l.amount)}</span>
          </div>
        </div>
      ))}
      <hr />
      <div className="pr-row pr-total">
        <span>ИТОГО</span>
        <span>{fmtMoney(sale.total)}</span>
      </div>
      {Number(sale.discount_total) > 0 && (
        <div className="pr-row">
          <span>в т. ч. скидка</span>
          <span>{fmtMoney(sale.discount_total)}</span>
        </div>
      )}
      {sale.payments.map((x) => (
        <div key={x.method} className="pr-row">
          <span>{x.method_display}</span>
          <span>{fmtMoney(x.amount)}</span>
        </div>
      ))}
      {change > 0 && (
        <div className="pr-row">
          <span>Сдача</span>
          <span>{fmtMoney(change)}</span>
        </div>
      )}
      <hr />
      <div>Продавец: {seller}</div>
      <div className="pr-center" style={{ marginTop: 6 }}>
        Не является кассовым чеком
      </div>
    </div>
  );
}
