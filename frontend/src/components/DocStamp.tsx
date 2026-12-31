import type { DocStatus } from "@/lib/types";

const MAP: Record<string, { cls: string; label: string }> = {
  draft: { cls: "stamp-draft", label: "Черновик" },
  posted: { cls: "stamp-ok", label: "Проведён" },
  shipped: { cls: "stamp-info", label: "В пути" },
  received: { cls: "stamp-ok", label: "Принят" },
};

export default function DocStamp({ status }: { status: DocStatus | string }) {
  const s = MAP[status] ?? { cls: "stamp-draft", label: status };
  return <span className={`stamp ${s.cls}`}>{s.label}</span>;
}
