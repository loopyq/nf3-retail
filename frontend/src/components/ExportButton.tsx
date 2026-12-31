import { FileDown } from "lucide-react";

/** Ссылка на выгрузку в Excel: браузер скачивает файл с сессией пользователя. */
export default function ExportButton({ href, label = "Excel", small }: { href: string; label?: string; small?: boolean }) {
  return (
    <a className={`btn${small ? " btn-sm" : ""}`} href={href} download title="Выгрузить в Excel">
      <FileDown /> {label}
    </a>
  );
}

/** Строка запроса из параметров страницы (без page/page_size — выгружается всё). */
export function exportQuery(sp: Record<string, string | string[] | undefined>, keys?: string[]) {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(sp)) {
    if (k === "page" || k === "page_size" || (keys && !keys.includes(k) && !k.startsWith("a."))) continue;
    for (const item of Array.isArray(v) ? v : [v]) if (item) q.append(k, item);
  }
  const s = q.toString();
  return s ? `?${s}` : "";
}
