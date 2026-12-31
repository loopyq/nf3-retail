"use client";

import { Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import FormError from "@/components/FormError";
import Modal from "@/components/Modal";
import { ApiError, clientApi } from "@/lib/client-api";
import { fmtDateTime } from "@/lib/format";
import type { Member, Role } from "@/lib/types";
import { errorText, toast } from "@/lib/toast";

type Draft = {
  id?: number;
  username: string;
  first_name: string;
  last_name: string;
  password: string;
  role: Role;
  is_active: boolean;
};

const EMPTY: Draft = { username: "", first_name: "", last_name: "", password: "", role: "employee", is_active: true };

function formatDate(iso: string | null) {
  return iso ? fmtDateTime(iso) : "ещё не входил";
}

export default function MembersManager({
  brand,
  members,
  myUsername,
}: {
  brand: string;
  members: Member[];
  myUsername: string;
}) {
  const router = useRouter();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);

  function open(d: Draft) {
    setError(null);
    setDraft(d);
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!draft) return;
    setBusy(true);
    setError(null);
    const { id, password, ...rest } = draft;
    const body = id ? { ...rest, ...(password && { password }) } : { ...rest, password };
    try {
      await clientApi(`/b/${brand}/members/${id ? `${id}/` : ""}`, { method: id ? "PATCH" : "POST", body });
      setDraft(null);
      toast.success(id ? `Сотрудник «${rest.username}»: изменения сохранены` : `Сотрудник «${rest.username}» добавлен — передайте ему логин и пароль`);
      router.refresh();
    } catch (err) {
      setError(err instanceof ApiError ? err : new ApiError(0, null));
      toast.error(errorText(err, "Не удалось сохранить."));
    } finally {
      setBusy(false);
    }
  }

  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setDraft((d) => (d ? { ...d, [k]: v } : d));
  const fe = error?.fields ?? {};
  const isNew = !draft?.id;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Сотрудники</h1>
          <p>Администратор управляет складами, сотрудниками и справочниками. Сотрудник работает с товарами, документами и продажами.</p>
        </div>
        <button className="btn btn-primary" onClick={() => open({ ...EMPTY })}>
          <Plus /> Добавить сотрудника
        </button>
      </div>

      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>Сотрудник</th>
              <th>Логин</th>
              <th>Роль</th>
              <th>Последний вход</th>
              <th>Доступ</th>
              <th className="actions" aria-label="Действия" />
            </tr>
          </thead>
          <tbody>
            {members.map((m) => (
              <tr key={m.id} className={m.is_active ? undefined : "row-off"}>
                <td style={{ fontWeight: 500 }}>
                  {[m.last_name, m.first_name].filter(Boolean).join(" ") || "—"}
                  {m.username === myUsername && <span className="faint"> (вы)</span>}
                </td>
                <td className="num">{m.username}</td>
                <td>{m.role === "admin" ? <span className="stamp stamp-accent">Администратор</span> : <span className="muted">Сотрудник</span>}</td>
                <td className="muted">{formatDate(m.last_login)}</td>
                <td>{m.is_active ? <span className="stamp stamp-ok">Открыт</span> : <span className="stamp stamp-draft">Закрыт</span>}</td>
                <td className="actions">
                  <button
                    className="btn btn-sm"
                    onClick={() =>
                      open({
                        id: m.id,
                        username: m.username,
                        first_name: m.first_name,
                        last_name: m.last_name,
                        password: "",
                        role: m.role,
                        is_active: m.is_active,
                      })
                    }
                  >
                    Изменить
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <Modal open={!!draft} title={isNew ? "Новый сотрудник" : "Изменить сотрудника"} onClose={() => setDraft(null)}>
        {draft && (
          <form onSubmit={save} noValidate>
            <FormError message={error?.message} />
            <div className="form-grid">
              <label className="field">
                <span>Фамилия</span>
                <input className="input" value={draft.last_name} onChange={(e) => set("last_name", e.target.value)} />
              </label>
              <label className="field">
                <span>Имя</span>
                <input className="input" value={draft.first_name} onChange={(e) => set("first_name", e.target.value)} />
              </label>
              <label className="field">
                <span>Логин</span>
                <input
                  className="input num"
                  value={draft.username}
                  onChange={(e) => set("username", e.target.value)}
                  disabled={!isNew}
                  aria-invalid={!!fe.username}
                  autoComplete="off"
                />
                {fe.username ? <span className="error">{fe.username}</span> : !isNew && <small>Логин не меняется</small>}
              </label>
              <label className="field">
                <span>{isNew ? "Пароль" : "Новый пароль"}</span>
                <input
                  className="input"
                  type="password"
                  value={draft.password}
                  onChange={(e) => set("password", e.target.value)}
                  aria-invalid={!!fe.password}
                  autoComplete="new-password"
                />
                {fe.password ? (
                  <span className="error">{fe.password}</span>
                ) : (
                  <small>{isNew ? "Не короче 8 символов" : "Оставьте пустым, чтобы не менять"}</small>
                )}
              </label>
              <label className="field">
                <span>Роль</span>
                <select className="select" value={draft.role} onChange={(e) => set("role", e.target.value as Role)}>
                  <option value="employee">Сотрудник</option>
                  <option value="admin">Администратор</option>
                </select>
              </label>
              <div className="field" style={{ justifyContent: "flex-end" }}>
                <label className="check">
                  <input type="checkbox" checked={draft.is_active} onChange={(e) => set("is_active", e.target.checked)} />
                  Доступ открыт
                </label>
              </div>
            </div>
            <div className="form-actions">
              <button type="button" className="btn btn-ghost" onClick={() => setDraft(null)}>
                Отмена
              </button>
              <button type="submit" className="btn btn-primary" disabled={busy}>
                {busy ? "Сохраняем…" : isNew ? "Добавить сотрудника" : "Сохранить"}
              </button>
            </div>
          </form>
        )}
      </Modal>
    </>
  );
}
