// Запросы к API из браузера: через nginx по относительному /api/, сессия в cookie, CSRF в заголовке.

export class ApiError extends Error {
  status: number;
  fields: Record<string, string>;
  data: unknown;

  constructor(status: number, data: unknown) {
    const { message, fields } = parseErrors(data, status);
    super(message);
    this.status = status;
    this.fields = fields;
    this.data = data;
  }

  /** Ошибки вложенного объекта, например {attributes: {color: "…"}}. */
  nested(key: string): Record<string, string> {
    const raw = (this.data as Record<string, unknown> | null)?.[key];
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
    return Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, first(v)]));
  }
}

function first(v: unknown): string {
  if (Array.isArray(v)) return first(v[0]);
  if (v && typeof v === "object") return first(Object.values(v)[0]);
  return v == null ? "" : String(v);
}

function parseErrors(data: unknown, status: number) {
  const fields: Record<string, string> = {};
  let message = "";
  if (Array.isArray(data)) message = first(data);
  else if (data && typeof data === "object") {
    for (const [k, v] of Object.entries(data as Record<string, unknown>)) {
      // «code» строкой — машинный код ошибки (not_authenticated…), списком — ошибка поля «Код»
      if (k === "code" && typeof v === "string") continue;
      if (k === "detail" || k === "non_field_errors") message = first(v);
      else fields[k] = first(v);
    }
  }
  if (!message) {
    if (Object.keys(fields).length) message = "Проверьте выделенные поля.";
    else if (status === 403) message = "Недостаточно прав для этого действия.";
    else if (status >= 500) message = "Ошибка на сервере. Повторите попытку через минуту.";
    else message = `Запрос не выполнен (код ${status}).`;
  }
  return { message, fields };
}

function csrfToken(): string {
  const m = document.cookie.match(/(?:^|;\s*)csrftoken=([^;]+)/);
  return m ? decodeURIComponent(m[1]) : "";
}

export async function ensureCsrf() {
  if (!csrfToken()) await fetch("/api/auth/csrf/", { credentials: "same-origin" });
}

type Options = { method?: "GET" | "POST" | "PATCH" | "PUT" | "DELETE"; body?: unknown };

export async function clientApi<T = unknown>(path: string, { method = "GET", body }: Options = {}): Promise<T> {
  if (method !== "GET") await ensureCsrf();
  const res = await fetch(`/api${path}`, {
    method,
    credentials: "same-origin",
    headers: {
      Accept: "application/json",
      ...(body !== undefined && { "Content-Type": "application/json" }),
      ...(method !== "GET" && { "X-CSRFToken": csrfToken() }),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    if (res.status === 403 && (data as { code?: string })?.code === "not_authenticated") {
      window.location.href = `/login?next=${encodeURIComponent(location.pathname)}`;
    }
    throw new ApiError(res.status, data);
  }
  return data as T;
}
