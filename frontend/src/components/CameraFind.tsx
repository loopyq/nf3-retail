"use client";

import { usePathname, useRouter } from "next/navigation";
import CameraScanButton from "./CameraScanButton";
import { findByCode } from "@/lib/scanner";
import { toast } from "@/lib/toast";

/**
 * Поиск камерой в списках. В каталоге точный штрихкод или артикул сразу открывает карточку товара,
 * иначе (и в остатках) код подставляется в поиск.
 */
export default function CameraFind({ brand, openProduct = false }: { brand: string; openProduct?: boolean }) {
  const router = useRouter();
  const path = usePathname();

  async function onCode(code: string) {
    if (openProduct) {
      try {
        const { exact } = await findByCode(brand, code);
        if (exact) return router.push(`/b/${brand}/products/${exact.id}`);
        toast.info(`Точного совпадения с «${code}» нет — показываем поиск`);
      } catch {
        /* покажем обычный поиск */
      }
    }
    const q = new URLSearchParams(window.location.search);
    q.set("search", code);
    q.delete("page");
    router.push(`${path}?${q}`);
  }

  return <CameraScanButton onCode={onCode} single label="Найти по штрихкоду камерой" />;
}
