"use client";

import { CircleAlert, CircleCheck, Info, X } from "lucide-react";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { toast, type Toast } from "@/lib/toast";

const ICON = { success: CircleCheck, error: CircleAlert, info: Info };
const MAX = 4;

export default function Toaster() {
  const [items, setItems] = useState<(Toast & { leaving?: boolean })[]>([]);
  const timers = useRef(new Map<number, ReturnType<typeof setTimeout>>());
  const pathname = usePathname();

  function close(id: number) {
    setItems((list) => list.map((t) => (t.id === id ? { ...t, leaving: true } : t)));
    setTimeout(() => setItems((list) => list.filter((t) => t.id !== id)), 180);
    const tm = timers.current.get(id);
    if (tm) clearTimeout(tm);
    timers.current.delete(id);
  }

  function push(t: Toast) {
    setItems((list) => [...list.slice(-(MAX - 1)), t]);
    timers.current.set(t.id, setTimeout(() => close(t.id), t.ttl));
  }

  useEffect(() => toast.subscribe(push), []);

  // Отложенные уведомления (toast.next) — после смены страницы
  useEffect(() => {
    for (const p of toast.takePending()) {
      if (p.kind === "error") toast.error(p.message);
      else if (p.kind === "info") toast.info(p.message);
      else toast.success(p.message);
    }
  }, [pathname]);

  return (
    <div className="toaster" aria-live="polite" aria-relevant="additions">
      {items.map((t) => {
        const Icon = ICON[t.kind];
        return (
          <div
            key={t.id}
            className={`toast toast-${t.kind}${t.leaving ? " is-leaving" : ""}`}
            role={t.kind === "error" ? "alert" : "status"}
            onMouseEnter={() => {
              const tm = timers.current.get(t.id);
              if (tm) clearTimeout(tm);
            }}
            onMouseLeave={() => timers.current.set(t.id, setTimeout(() => close(t.id), 2500))}
          >
            <Icon aria-hidden />
            <span className="toast-text">{t.message}</span>
            <button type="button" className="toast-close" aria-label="Закрыть уведомление" onClick={() => close(t.id)}>
              <X />
            </button>
          </div>
        );
      })}
    </div>
  );
}
