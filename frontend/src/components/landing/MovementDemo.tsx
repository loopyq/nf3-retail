"use client";

import { useEffect, useRef, useState } from "react";

// Путь одной партии товара по системе: отправка → в пути → приёмка → продажа.
// Это и есть суть учёта, поэтому первый экран показывает его, а не картинку.

type Step = {
  tab: string;
  stamp: string;
  tone: "draft" | "info" | "ok";
  qty: [number, number, number];
  delta: [number, number, number];
  note: string;
};

const STEPS: Step[] = [
  { tab: "Черновик", stamp: "Черновик", tone: "draft", qty: [120, 0, 8], delta: [0, 0, 0], note: "Перемещение ПМ-000041: 24 шт со склада на точку" },
  { tab: "Отправка", stamp: "Отправлено", tone: "info", qty: [96, 24, 8], delta: [-24, 24, 0], note: "Склад отправил — товар числится в пути, а не пропадает" },
  { tab: "Приёмка", stamp: "Принято", tone: "ok", qty: [96, 0, 32], delta: [0, -24, 24], note: "Точка пересчитала сканером: принято 24 из 24" },
  { tab: "Продажа", stamp: "Продано", tone: "ok", qty: [96, 0, 31], delta: [0, 0, -1], note: "Чек ПР-001233 · 1 990,00 ₽ · картой" },
];

const PLACES = [
  { name: "Центральный склад", kind: "Склад" },
  { name: "В пути", kind: "ПМ-000041" },
  { name: "Точка на Ленина", kind: "Точка продаж" },
];

export default function MovementDemo() {
  const [i, setI] = useState(0);
  const [auto, setAuto] = useState(false);
  const paused = useRef(false);

  useEffect(() => {
    // без автопрокрутки для тех, кто отключил анимацию в системе
    setAuto(!window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  }, []);

  useEffect(() => {
    if (!auto) return;
    const t = setInterval(() => {
      if (!paused.current) setI((x) => (x + 1) % STEPS.length);
    }, 2800);
    return () => clearInterval(t);
  }, [auto]);

  const s = STEPS[i];
  return (
    <figure
      className="lp-move"
      onMouseEnter={() => (paused.current = true)}
      onMouseLeave={() => (paused.current = false)}
      onFocus={() => (paused.current = true)}
      onBlur={() => (paused.current = false)}
      aria-label="Пример: перемещение товара со склада на точку и продажа"
    >
      <header className="lp-move-head">
        <div>
          <span className="lp-label">Товар</span>
          <strong>Джемпер тонкий</strong>
          <span className="lp-mono lp-dim">D-00016</span>
        </div>
        <span className={`lp-stamp lp-stamp-${s.tone}`} key={s.stamp}>
          {s.stamp}
        </span>
      </header>

      <ol className="lp-places">
        {PLACES.map((p, k) => {
          const d = s.delta[k];
          return (
            <li key={p.name} className={`${k === 1 ? "lp-transit" : ""}${d ? " is-changed" : ""}`}>
              <div className="lp-place">
                <span>{p.name}</span>
                <span className="lp-label">{p.kind}</span>
              </div>
              <div className="lp-qty">
                {d !== 0 && (
                  <span className={`lp-delta ${d > 0 ? "is-plus" : "is-minus"}`} key={`${i}-${k}`}>
                    {d > 0 ? `+${d}` : `−${-d}`}
                  </span>
                )}
                <span className="lp-num" key={`n${i}-${k}`}>
                  {k === 1 && s.qty[k] === 0 ? "—" : s.qty[k]}
                </span>
              </div>
            </li>
          );
        })}
      </ol>

      <figcaption className="lp-move-note" aria-live="polite">
        {s.note}
      </figcaption>

      <div className="lp-steps" role="tablist" aria-label="Шаги">
        {STEPS.map((st, k) => (
          <button
            key={st.tab}
            type="button"
            role="tab"
            aria-selected={k === i}
            className={k === i ? "is-on" : k < i ? "is-done" : ""}
            onClick={() => {
              setI(k);
              setAuto(false);
            }}
          >
            <span className="lp-mono">{k + 1}</span> {st.tab}
          </button>
        ))}
      </div>
    </figure>
  );
}
