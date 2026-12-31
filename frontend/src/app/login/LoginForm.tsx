"use client";

import { useState } from "react";
import { ApiError, clientApi } from "@/lib/client-api";

export default function LoginForm({ next, autoFocus = true }: { next: string; autoFocus?: boolean }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setBusy(true);
    setError("");
    try {
      await clientApi("/auth/login/", {
        method: "POST",
        body: { username: form.get("username"), password: form.get("password") },
      });
      // Полная перезагрузка: серверные компоненты должны увидеть новую cookie сессии
      window.location.assign(next);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Нет связи с сервером. Проверьте подключение.");
      setBusy(false);
    }
  }

  return (
    <form onSubmit={onSubmit} noValidate>
      {error && (
        <div className="alert alert-error" role="alert">
          {error}
        </div>
      )}
      <label className="field">
        <span>Логин</span>
        <input className="input" name="username" autoComplete="username" autoFocus={autoFocus} required />
      </label>
      <label className="field">
        <span>Пароль</span>
        <input className="input" name="password" type="password" autoComplete="current-password" required />
      </label>
      <button className="btn btn-primary" type="submit" disabled={busy}>
        {busy ? "Входим…" : "Войти"}
      </button>
      <p className="faint" style={{ margin: 0, fontSize: 13 }}>
        Забыли пароль — обратитесь к администратору вашего бренда.
      </p>
    </form>
  );
}
