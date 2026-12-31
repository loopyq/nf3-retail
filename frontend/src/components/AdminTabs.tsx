"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const TABS = [
  { path: "locations", label: "Склады и точки" },
  { path: "members", label: "Сотрудники" },
  { path: "categories", label: "Категории" },
  { path: "attributes", label: "Характеристики" },
  { path: "brand", label: "Бренд" },
];

export default function AdminTabs({ base }: { base: string }) {
  const pathname = usePathname();
  return (
    <nav className="tabs" aria-label="Разделы администрирования">
      {TABS.map((t) => {
        const href = `${base}/${t.path}`;
        return (
          <Link key={t.path} href={href} className="tab" aria-current={pathname.startsWith(href) ? "page" : undefined}>
            {t.label}
          </Link>
        );
      })}
    </nav>
  );
}
