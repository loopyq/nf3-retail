import type { Metadata } from "next";
import { cookies } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import Landing from "@/components/landing/Landing";
import LogoutButton from "@/components/LogoutButton";
import { getMe, serverApi } from "@/lib/server-api";
import { ROLE_LABEL } from "@/lib/types";

const TITLE = "nf3 учёт — складской учёт, перемещения и продажи в браузере";
const DESCRIPTION =
  "Учёт товара для своих магазинов: остатки по складам и точкам, перемещения в два шага, инвентаризация, продажи без кассы, отчёты и Excel. Сканирование штрихкодов камерой телефона.";

export const metadata: Metadata = {
  title: { absolute: TITLE },
  description: DESCRIPTION,
  keywords: ["складской учёт", "учёт товара", "остатки на складе", "перемещение товара", "инвентаризация", "учёт продаж", "сканер штрихкодов телефон", "учёт для магазина"],
  alternates: { canonical: "/" },
  robots: { index: true, follow: true },
  openGraph: {
    type: "website",
    locale: "ru_RU",
    url: "/",
    siteName: "nf3 учёт",
    title: "Сколько товара, где он и куда едет — nf3 учёт",
    description: "Склады, точки, перемещения, инвентаризация и продажи в браузере. Сканер — камера телефона.",
    images: [{ url: "/og.png", width: 1200, height: 630, alt: "nf3 учёт: остатки на складе, в пути и на точке" }],
  },
  twitter: {
    card: "summary_large_image",
    title: "Сколько товара, где он и куда едет — nf3 учёт",
    description: "Склады, точки, перемещения, инвентаризация и продажи в браузере.",
    images: ["/og.png"],
  },
};

const JSON_LD = {
  "@context": "https://schema.org",
  "@type": "SoftwareApplication",
  name: "nf3 учёт",
  url: "https://example.org/",
  applicationCategory: "BusinessApplication",
  operatingSystem: "Web",
  inLanguage: "ru",
  description: DESCRIPTION,
  image: "https://example.org/og.png",
  featureList: [
    "Остатки по складам и точкам продаж",
    "Перемещения: отправка, в пути, приёмка",
    "Инвентаризация со сканером",
    "Продажи, скидки, смешанная оплата, возвраты",
    "Отчёты и выгрузка в Excel",
    "Сканирование штрихкодов камерой телефона",
  ],
};

async function demoRoles(): Promise<Record<string, boolean>> {
  try {
    return await serverApi<Record<string, boolean>>("/auth/demo/");
  } catch {
    return {};
  }
}

export default async function Home() {
  // Без сессии — презентация; с сессией — сразу в работу
  if (!(await cookies()).has("sessionid"))
    return (
      <>
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(JSON_LD) }} />
        <Landing demo={await demoRoles()} />
      </>
    );
  const me = await getMe();
  if (me.brands.length === 1) redirect(`/b/${me.brands[0].slug}`);

  return (
    <main className="login">
      <div className="login-card">
        <header>
          <div className="wordmark">
            <b>nf3</b> учёт
          </div>
          <h1>{me.brands.length ? "Выберите бренд" : "Нет доступа к брендам"}</h1>
        </header>
        <div style={{ padding: "8px 8px 12px" }}>
          {me.brands.length === 0 && (
            <p className="muted" style={{ padding: "8px 14px", margin: 0 }}>
              Ваша учётная запись не привязана ни к одному бренду. Попросите администратора бренда добавить вас.
            </p>
          )}
          {me.brands.map((b) => (
            <Link key={b.slug} href={`/b/${b.slug}`} className="nav-link" style={{ justifyContent: "space-between" }}>
              <span style={{ color: "var(--text)", fontWeight: 600 }}>{b.name}</span>
              <span className="faint" style={{ fontSize: 13 }}>{ROLE_LABEL[b.role]}</span>
            </Link>
          ))}
        </div>
        <div className="sidebar-foot">
          <span className="user-name">{me.full_name}</span>
          <LogoutButton />
        </div>
      </div>
    </main>
  );
}
