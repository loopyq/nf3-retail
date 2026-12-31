"use client";

import { useEffect, useRef } from "react";
import { clientApi } from "./client-api";
import type { Page, ProductRow } from "./types";

/** «12*код» → { qty: 12, code: "код" }; без множителя — qty 1. */
export function parseQtyCode(input: string): { qty: number; code: string } {
  const m = /^\s*(\d+(?:[.,]\d+)?)\s*[*xх]\s*(.+)$/i.exec(input);
  if (m) return { qty: Number(m[1].replace(",", ".")), code: m[2].trim() };
  return { qty: 1, code: input.trim() };
}

/** Найти активный товар по точному штрихкоду или артикулу. */
export async function findByCode(brand: string, code: string): Promise<{ exact: ProductRow | null; results: ProductRow[] }> {
  const data = await clientApi<Page<ProductRow>>(`/b/${brand}/products/?search=${encodeURIComponent(code)}&is_active=true&page_size=8`);
  const lc = code.toLowerCase();
  const exact = data.results.find((p) => p.barcode === code || p.sku.toLowerCase() === lc) ?? null;
  return { exact, results: data.results };
}

/**
 * Сканер штрихкодов работает как клавиатура: очень быстро «печатает» код и нажимает Enter.
 * Хук ловит такую серию на всей странице, когда фокус не в поле ввода текста
 * (иначе код обработает само поле), и отдаёт код в onScan.
 */
export function useBarcodeScanner(onScan: (code: string) => void, { minLength = 4, maxGapMs = 45 } = {}) {
  const buf = useRef("");
  const last = useRef(0);
  const cb = useRef(onScan);
  cb.current = onScan;

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const t = e.target as HTMLElement | null;
      const typing =
        t && (t.tagName === "TEXTAREA" || t.isContentEditable || (t.tagName === "INPUT" && !["checkbox", "radio", "button"].includes((t as HTMLInputElement).type)));
      if (typing || e.ctrlKey || e.altKey || e.metaKey) return;
      const now = performance.now();
      if (now - last.current > maxGapMs) buf.current = "";
      last.current = now;
      if (e.key === "Enter") {
        if (buf.current.length >= minLength) {
          e.preventDefault();
          cb.current(buf.current);
        }
        buf.current = "";
      } else if (e.key.length === 1) {
        buf.current += e.key;
      }
    }
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [minLength, maxGapMs]);
}
