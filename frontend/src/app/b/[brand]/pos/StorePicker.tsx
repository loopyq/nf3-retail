"use client";

import { Store } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import type { Location } from "@/lib/types";

export const lastStoreKey = (brand: string) => `pos-store:${brand}`;

export default function StorePicker({ brand, stores }: { brand: string; stores: Location[] }) {
  const router = useRouter();
  useEffect(() => {
    try {
      const last = localStorage.getItem(lastStoreKey(brand));
      if (last && stores.some((s) => String(s.id) === last) && !new URLSearchParams(location.search).has("choose")) {
        router.replace(`/b/${brand}/pos/${last}`);
      }
    } catch {
      /* хранилище недоступно — просто показываем выбор */
    }
  }, [brand, stores, router]);

  return (
    <div className="store-grid">
      {stores.map((s) => (
        <Link key={s.id} href={`/b/${brand}/pos/${s.id}`} className="store-card">
          <Store aria-hidden />
          <span>
            <strong>{s.name}</strong>
            <small>{s.address || <span className="num">{s.code}</span>}</small>
          </span>
        </Link>
      ))}
    </div>
  );
}
