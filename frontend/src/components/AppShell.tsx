"use client";

import { BarChart3, Boxes, ChevronsUpDown, FileSpreadsheet, FileText, LayoutGrid, Menu, Package, ReceiptText, Settings2, ShoppingCart } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import type { BrandRef } from "@/lib/types";
import { ROLE_LABEL } from "@/lib/types";
import LogoutButton from "./LogoutButton";

type NavItem = { href: string; label: string; icon: React.ComponentType; exact?: boolean };

// Разделы появляются здесь по мере готовности этапов
function workNav(base: string): NavItem[] {
  return [
    { href: base, label: "Сводка", icon: LayoutGrid, exact: true },
    { href: `${base}/pos`, label: "Продажа", icon: ShoppingCart },
    { href: `${base}/sales`, label: "Продажи и возвраты", icon: ReceiptText },
    { href: `${base}/products`, label: "Товары", icon: Package },
    { href: `${base}/stock`, label: "Остатки", icon: Boxes },
    { href: `${base}/docs`, label: "Документы", icon: FileText },
    { href: `${base}/reports`, label: "Отчёты", icon: BarChart3 },
    { href: `${base}/import`, label: "Загрузка из Excel", icon: FileSpreadsheet },
  ];
}

function NavLink({ item, admin }: { item: NavItem; admin?: boolean }) {
  const pathname = usePathname();
  const active = item.exact ? pathname === item.href : pathname === item.href || pathname.startsWith(item.href + "/");
  const Icon = item.icon;
  return (
    <Link href={item.href} className={`nav-link${admin ? " admin" : ""}`} aria-current={active ? "page" : undefined}>
      <Icon />
      {item.label}
    </Link>
  );
}

export default function AppShell({
  brand,
  brands,
  userName,
  children,
}: {
  brand: BrandRef;
  brands: BrandRef[];
  userName: string;
  children: React.ReactNode;
}) {
  const base = `/b/${brand.slug}`;
  const pathname = usePathname();
  const [menu, setMenu] = useState(false);
  useEffect(() => setMenu(false), [pathname]);

  return (
    <div className="shell" data-menu={menu ? "open" : "closed"}>
      <aside className="sidebar" aria-label="Основное меню">
        <div className="sidebar-head">
          <div className="wordmark">
            <b>nf3</b> учёт
          </div>
          {brands.length > 1 ? (
            <details className="brand-switch">
              <summary aria-label="Сменить бренд">
                <span>{brand.name}</span>
                <ChevronsUpDown size={15} className="faint" />
              </summary>
              <div className="brand-menu">
                {brands.map((b) => (
                  <a key={b.slug} href={`/b/${b.slug}`} aria-current={b.slug === brand.slug}>
                    {b.name}
                  </a>
                ))}
              </div>
            </details>
          ) : (
            <div className="brand-switch">
              <div className="brand-current">{brand.name}</div>
            </div>
          )}
        </div>

        <nav className="nav">
          <div className="nav-group">
            <span className="label">Работа</span>
            {workNav(base).map((i) => (
              <NavLink key={i.href} item={i} />
            ))}
          </div>
          {brand.role === "admin" && (
            <div className="nav-group">
              <span className="label">Управление</span>
              <NavLink item={{ href: `${base}/admin`, label: "Администрирование", icon: Settings2 }} admin />
            </div>
          )}
        </nav>

        <div className="sidebar-foot">
          <div style={{ minWidth: 0 }}>
            <div className="user-name">{userName}</div>
            <div className="user-role">{ROLE_LABEL[brand.role]}</div>
          </div>
          <LogoutButton />
        </div>
      </aside>

      <div style={{ minWidth: 0 }}>
        <div className="mobile-bar">
          <button
            type="button"
            className="btn btn-ghost icon-btn menu-toggle"
            aria-label="Открыть меню"
            aria-expanded={menu}
            onClick={() => setMenu((v) => !v)}
          >
            <Menu />
          </button>
          <span style={{ fontWeight: 600 }}>{brand.name}</span>
        </div>
        <main className="content" onClick={() => menu && setMenu(false)}>
          {children}
        </main>
      </div>
    </div>
  );
}
