"use client";

export default function Error({ reset }: { error: Error; reset: () => void }) {
  return (
    <div className="panel" style={{ margin: 24 }}>
      <div className="empty">
        <h3>Не удалось загрузить страницу</h3>
        <p>Сервер не ответил или вернул ошибку. Повторите попытку; если ошибка повторяется — сообщите администратору.</p>
        <button className="btn" onClick={reset}>
          Повторить
        </button>
      </div>
    </div>
  );
}
