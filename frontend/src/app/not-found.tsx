import Link from "next/link";

export default function NotFound() {
  return (
    <main className="login">
      <div className="login-card">
        <header>
          <div className="wordmark">
            <b>nf3</b> учёт
          </div>
          <h1>Страница не найдена</h1>
        </header>
        <div style={{ padding: "16px 22px 22px" }}>
          <p className="muted" style={{ marginTop: 0 }}>
            Адрес неверный или у вас нет доступа к этому разделу.
          </p>
          <Link className="btn" href="/">
            На главную
          </Link>
        </div>
      </div>
    </main>
  );
}
