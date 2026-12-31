"use client";

import { ScanBarcode, Search } from "lucide-react";
import { forwardRef, useEffect, useId, useImperativeHandle, useRef, useState } from "react";
import { clientApi } from "@/lib/client-api";
import { fmtMoney, fmtNumber } from "@/lib/format";
import { findByCode, parseQtyCode } from "@/lib/scanner";
import type { Page, ProductRow } from "@/lib/types";
import CameraScanButton from "./CameraScanButton";
import { cameraPanel } from "@/lib/camera-scan";

export type PickerHandle = { focus: () => void; scan: (raw: string) => Promise<void> };

/**
 * Поиск товара для строки документа: наименование, артикул или штрихкод.
 * Enter при точном совпадении штрихкода/артикула добавляет товар сразу — так работает сканер.
 * «12*код» — сразу 12 единиц. После добавления курсор остаётся здесь: можно сканировать подряд.
 */
const ProductPicker = forwardRef<PickerHandle, {
  brand: string;
  onPick: (p: ProductRow, qty: number) => void;
  onNotFound?: (code: string) => void;
  placeholder?: string;
  autoFocus?: boolean;
  /** Обработчик кода с камеры; по умолчанию — тот же поиск, что у ручного сканера. */
  onCamera?: (code: string) => void;
}>(function ProductPicker({ brand, onPick, onNotFound, placeholder = "Наименование, артикул или штрихкод — сканер тоже работает", autoFocus, onCamera }, ref) {
  const [q, setQ] = useState("");
  const [items, setItems] = useState<ProductRow[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [loading, setLoading] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const reqId = useRef(0);
  const listId = useId();

  function pick(p: ProductRow, qty = 1) {
    onPick(p, qty);
    reqId.current++; // отменить запоздавший поиск
    setQ("");
    setItems([]);
    setOpen(false);
    if (!cameraPanel.open) input.current?.focus();
  }

  async function scan(raw: string) {
    const { qty, code } = parseQtyCode(raw);
    if (!code) return;
    const { exact, results } = await findByCode(brand, code);
    if (exact) return pick(exact, qty);
    setQ(raw);
    setItems(results);
    setOpen(true);
    if (!results.length) onNotFound?.(code);
    if (!cameraPanel.open) input.current?.focus();
  }

  useImperativeHandle(ref, () => ({ focus: () => input.current?.focus(), scan }));

  useEffect(() => {
    const term = parseQtyCode(q).code;
    if (!term) {
      setItems([]);
      return;
    }
    const id = ++reqId.current;
    const t = setTimeout(async () => {
      setLoading(true);
      try {
        const data = await clientApi<Page<ProductRow>>(`/b/${brand}/products/?search=${encodeURIComponent(term)}&is_active=true&page_size=8`);
        if (id === reqId.current) {
          setItems(data.results);
          setActive(0);
          setOpen(true);
        }
      } finally {
        if (id === reqId.current) setLoading(false);
      }
    }, 180);
    return () => clearTimeout(t);
  }, [q, brand]);

  async function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setOpen(true);
      setActive((a) => Math.min(a + 1, items.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => Math.max(a - 1, 0));
    } else if (e.key === "Escape") {
      setOpen(false);
    } else if (e.key === "Enter") {
      e.preventDefault();
      const raw = q;
      const { qty, code } = parseQtyCode(raw);
      if (!code) return;
      const lc = code.toLowerCase();
      // Точное совпадение среди уже найденного, иначе — выбранная стрелками строка, иначе — запрос
      const exactLocal = items.find((p) => p.barcode === code || p.sku.toLowerCase() === lc);
      if (exactLocal) return pick(exactLocal, qty);
      if (open && items[active] && items.length) return pick(items[active], qty);
      await scan(raw);
    }
  }

  return (
    <div className="picker">
      <div className="search">
        <Search aria-hidden />
        <input
          ref={input}
          className="input"
          value={q}
          autoFocus={autoFocus}
          placeholder={placeholder}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={onKeyDown}
          onFocus={() => items.length && setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 150)}
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-label="Поиск товара"
        />
        <ScanBarcode className="picker-scan" aria-hidden />
        <CameraScanButton onCode={(c) => (onCamera ? onCamera(c) : scan(c))} />
      </div>
      {open && parseQtyCode(q).code && (
        <ul className="picker-list" id={listId} role="listbox">
          {items.length === 0 ? (
            <li className="picker-empty">{loading ? "Ищем…" : "Ничего не найдено"}</li>
          ) : (
            items.map((p, i) => (
              <li
                key={p.id}
                role="option"
                aria-selected={i === active}
                onMouseDown={(e) => {
                  e.preventDefault();
                  pick(p, parseQtyCode(q).qty);
                }}
                onMouseEnter={() => setActive(i)}
              >
                <span className="num">{p.sku}</span>
                <span className="picker-name">{p.name}</span>
                <span className="num faint">
                  {fmtNumber(p.stock_total ?? 0)} {p.unit_display}
                </span>
                <span className="num faint">{fmtMoney(p.price)}</span>
              </li>
            ))
          )}
        </ul>
      )}
    </div>
  );
});

export default ProductPicker;
