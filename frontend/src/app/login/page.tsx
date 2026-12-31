import { ArrowLeft } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import DemoButtons from "@/components/landing/DemoButtons";
import "@/components/landing/landing.css";
import { serverApi } from "@/lib/server-api";
import LoginForm from "./LoginForm";

export const metadata: Metadata = { title: "Вход" };

async function demoRoles(): Promise<Record<string, boolean>> {
  try {
    return await serverApi<Record<string, boolean>>("/auth/demo/");
  } catch {
    return {};
  }
}

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const { next } = await searchParams;
  // Только относительные пути внутри сайта — защита от открытого редиректа
  const safeNext = next && next.startsWith("/") && !next.startsWith("//") ? next : "/";
  const demo = await demoRoles();
  return (
    <main className="login">
      <div className="login-stack">
        <Link href="/" className="login-back">
          <ArrowLeft aria-hidden /> На главную
        </Link>
        <div className="login-card">
          <header>
            <div className="wordmark">
              <b>nf3</b> учёт
            </div>
            <h1>Вход в систему</h1>
          </header>
          <LoginForm next={safeNext} />
        </div>
        {Object.values(demo).some(Boolean) && (
          <div className="login-card login-demo">
            <header>
              <h2>Демо без пароля</h2>
              <p className="muted">Готовый бренд со складами, точками и продажами.</p>
            </header>
            <div className="login-demo-body">
              <DemoButtons available={demo} />
            </div>
          </div>
        )}
      </div>
    </main>
  );
}
