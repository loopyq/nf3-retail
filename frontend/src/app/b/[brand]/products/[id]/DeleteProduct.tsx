"use client";

import { Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ApiError, clientApi } from "@/lib/client-api";
import { errorText, toast } from "@/lib/toast";

export default function DeleteProduct({ brand, id, name }: { brand: string; id: number; name: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function remove() {
    if (!confirm(`Удалить товар «${name}»? Это действие не отменить. Если товар больше не продаётся, лучше отключите его.`)) return;
    setBusy(true);
    try {
      await clientApi(`/b/${brand}/products/${id}/`, { method: "DELETE" });
      toast.next("success", `Товар «${name}» удалён`);
      router.push(`/b/${brand}/products`);
      router.refresh();
    } catch (err) {
      toast.error(errorText(err, "Не удалось удалить товар."));
      setBusy(false);
    }
  }

  return (
    <button type="button" className="btn btn-ghost btn-danger" onClick={remove} disabled={busy}>
      <Trash2 /> Удалить
    </button>
  );
}
