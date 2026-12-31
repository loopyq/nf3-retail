// Всплывающие уведомления (аналог django.contrib.messages): зелёное — успех, красное — ошибка.
// toast.success("…") — показать сейчас; toast.next("success", "…") — показать на следующей странице
// (после router.push / перезагрузки), как сообщение Django после редиректа.

export type ToastKind = "success" | "error" | "info";
export type Toast = { id: number; kind: ToastKind; message: string; ttl: number };

type Listener = (t: Toast) => void;
const listeners = new Set<Listener>();
let seq = 0;
const PENDING = "nf3-pending-toasts";

function emit(kind: ToastKind, message: string, ttl?: number) {
  const t: Toast = { id: ++seq, kind, message, ttl: ttl ?? (kind === "error" ? 8000 : 4000) };
  listeners.forEach((l) => l(t));
}

export const toast = {
  success: (m: string, ttl?: number) => emit("success", m, ttl),
  error: (m: string, ttl?: number) => emit("error", m, ttl),
  info: (m: string, ttl?: number) => emit("info", m, ttl),
  /** Показать после перехода на другую страницу. */
  next(kind: ToastKind, message: string) {
    try {
      const list = JSON.parse(sessionStorage.getItem(PENDING) || "[]");
      list.push({ kind, message });
      sessionStorage.setItem(PENDING, JSON.stringify(list.slice(-4)));
    } catch {
      emit(kind, message);
    }
  },
  subscribe(l: Listener) {
    listeners.add(l);
    return () => {
      listeners.delete(l);
    };
  },
  /** Отложенные уведомления — забирает Toaster при каждом показе страницы. */
  takePending(): { kind: ToastKind; message: string }[] {
    try {
      const list = JSON.parse(sessionStorage.getItem(PENDING) || "[]");
      sessionStorage.removeItem(PENDING);
      return Array.isArray(list) ? list : [];
    } catch {
      return [];
    }
  },
};

/** Текст ошибки для уведомления из любого исключения. */
export function errorText(e: unknown, fallback = "Действие не выполнено.") {
  if (!(e instanceof Error) || !e.message) return fallback;
  // ошибки полей (ApiError.fields): вместо общего «Проверьте поля» — первая конкретная причина
  const fields = (e as Error & { fields?: Record<string, string> }).fields;
  const firstField = fields && Object.values(fields).find(Boolean);
  return firstField ? `Не сохранено: ${firstField}` : e.message;
}
