"use client";

import { FileText, ImagePlus, Paperclip, Star, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { ensureCsrf } from "@/lib/client-api";
import { fmtSize } from "@/lib/format";
import type { ProductFile, ProductImage } from "@/lib/types";
import { errorText, toast } from "@/lib/toast";

function csrf() {
  const m = document.cookie.match(/(?:^|;\s*)csrftoken=([^;]+)/);
  return m ? decodeURIComponent(m[1]) : "";
}

async function send(url: string, method: string, body?: FormData) {
  await ensureCsrf();
  const res = await fetch(url, { method, body, credentials: "same-origin", headers: { "X-CSRFToken": csrf() } });
  if (!res.ok) {
    const data = await res.json().catch(() => null);
    const msg = data && typeof data === "object" ? Object.values(data as Record<string, unknown>).flat()[0] : null;
    throw new Error(typeof msg === "string" ? msg : `Ошибка ${res.status}`);
  }
}

export default function ProductMedia({
  brand,
  productId,
  images,
  files,
}: {
  brand: string;
  productId: number;
  images: ProductImage[];
  files: ProductFile[];
}) {
  const router = useRouter();
  const imgInput = useRef<HTMLInputElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const base = `/api/b/${brand}/products/${productId}`;

  const DONE: Record<string, string> = { images: "Фото загружено", file: "Файл прикреплён", del: "Удалено", main: "Главное фото выбрано" };

  async function run(label: string, fn: () => Promise<void>) {
    setBusy(label);
    setError("");
    try {
      await fn();
      toast.success(DONE[label] ?? "Готово");
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось выполнить действие.");
      toast.error(errorText(e, "Не удалось выполнить действие."));
    } finally {
      setBusy(null);
    }
  }

  function uploadImages(list: FileList | null) {
    if (!list?.length) return;
    const fd = new FormData();
    for (const f of list) fd.append("image", f);
    run("images", () => send(`${base}/images/`, "POST", fd));
    if (imgInput.current) imgInput.current.value = "";
  }

  function uploadFile(list: FileList | null) {
    const f = list?.[0];
    if (!f) return;
    const fd = new FormData();
    fd.append("file", f);
    fd.append("title", f.name);
    run("file", () => send(`${base}/files/`, "POST", fd));
    if (fileInput.current) fileInput.current.value = "";
  }

  return (
    <section className="panel">
      <div className="panel-head">
        <h2>Фото и файлы</h2>
      </div>
      <div className="panel-body">
        {error && (
          <div className="alert alert-error" role="alert" style={{ marginBottom: 12 }}>
            {error}
          </div>
        )}

        <div className="gallery">
          {images.map((img) => (
            <figure key={img.id} className={img.is_main ? "is-main" : undefined}>
              <a href={img.url} target="_blank" rel="noopener">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={img.thumb_url} alt="" loading="lazy" />
              </a>
              <figcaption>
                {img.is_main ? (
                  <span className="label" style={{ color: "var(--accent)" }}>
                    Главное
                  </span>
                ) : (
                  <button
                    type="button"
                    className="btn btn-ghost icon-btn"
                    title="Сделать главным"
                    aria-label="Сделать главным"
                    disabled={!!busy}
                    onClick={() => run("main", () => send(`${base}/images/${img.id}/make-main/`, "POST"))}
                  >
                    <Star />
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-ghost icon-btn"
                  title="Удалить фото"
                  aria-label="Удалить фото"
                  disabled={!!busy}
                  onClick={() => confirm("Удалить фото?") && run("del", () => send(`${base}/images/${img.id}/`, "DELETE"))}
                >
                  <X />
                </button>
              </figcaption>
            </figure>
          ))}
          <button type="button" className="gallery-add" onClick={() => imgInput.current?.click()} disabled={!!busy}>
            <ImagePlus />
            <span>{busy === "images" ? "Загружаем…" : "Добавить фото"}</span>
          </button>
          <input
            ref={imgInput}
            type="file"
            accept="image/jpeg,image/png,image/webp,image/gif"
            multiple
            hidden
            onChange={(e) => uploadImages(e.target.files)}
          />
        </div>

        <div className="label" style={{ margin: "18px 0 6px" }}>
          Документы
        </div>
        {files.length > 0 && (
          <ul className="files">
            {files.map((f) => (
              <li key={f.id}>
                <FileText aria-hidden />
                <a href={f.url}>{f.title}</a>
                <span className="faint num">{fmtSize(f.size)}</span>
                <button
                  type="button"
                  className="btn btn-ghost icon-btn"
                  aria-label={`Удалить ${f.title}`}
                  disabled={!!busy}
                  onClick={() => confirm(`Удалить файл «${f.title}»?`) && run("del", () => send(`${base}/files/${f.id}/`, "DELETE"))}
                >
                  <X />
                </button>
              </li>
            ))}
          </ul>
        )}
        <button type="button" className="btn btn-sm" onClick={() => fileInput.current?.click()} disabled={!!busy}>
          <Paperclip /> {busy === "file" ? "Загружаем…" : "Прикрепить файл"}
        </button>
        <input ref={fileInput} type="file" hidden onChange={(e) => uploadFile(e.target.files)} />
        <p className="faint" style={{ fontSize: 12.5, margin: "8px 0 0" }}>
          Фото до 15 МБ, файлы до 50 МБ. Видны только сотрудникам бренда.
        </p>
      </div>
    </section>
  );
}
