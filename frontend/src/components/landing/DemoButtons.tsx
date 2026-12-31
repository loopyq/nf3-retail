"use client";

import { ArrowRight } from "lucide-react";
import { useState } from "react";
import { ApiError, clientApi } from "@/lib/client-api";

const ROLES = [
  { role: "employee", title: "Продавец", text: "Касса, остатки, приёмка товара" },
  { role: "admin", title: "Администратор", text: "Всё, плюс склады, сотрудники и отчёты" },
] as const;

export default function DemoButtons({ available }: { available: Record<string, boolean> }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");

  async function enter(role: string) {
    setBusy(role);
    setError("");
    try {
      await clientApi("/auth/demo/", { method: "POST", body: { role } });
      window.location.assign("/");
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Нет связи с сервером. Проверьте подключение.");
      setBusy(null);
    }
  }

  return (
    <div className="lp-demo-roles">
      {ROLES.filter((r) => available[r.role]).map((r) => (
        <button key={r.role} type="button" className="lp-role" onClick={() => enter(r.role)} disabled={!!busy}>
          <span>
            <strong>{busy === r.role ? "Входим…" : `Войти как ${r.title.toLowerCase()}`}</strong>
            <small>{r.text}</small>
          </span>
          <ArrowRight aria-hidden />
        </button>
      ))}
      {error && (
        <p className="text-danger" role="alert" style={{ margin: 0, fontSize: 14 }}>
          {error}
        </p>
      )}
    </div>
  );
}
