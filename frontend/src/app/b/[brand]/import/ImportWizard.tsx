"use client";

import { FileDown, Upload } from "lucide-react";
import Link from "next/link";
import { useRef, useState } from "react";
import FormError from "@/components/FormError";
import { ensureCsrf } from "@/lib/client-api";
import { flattenTree, fmtMoney, fmtNumber } from "@/lib/format";
import type { Category, InventoryListRow, Location } from "@/lib/types";
import { toast } from "@/lib/toast";

type Kind = "products" | "receipt" | "inventory";

type PreviewData = {
  token: string;
  counts: Record<string, number | string>;
  errors: { row: number; message: string }[];
  errors_total: number;
  warnings: string[];
  preview: Record<string, string | number>[];
  valid: number;
};

type Result = Record<string, number | string>;

const TITLES: Record<Kind, string> = { products: "Товары", receipt: "Поступление", inventory: "Факт инвентаризации" };
const HINTS: Record<Kind, string> = {
  products:
    "Новые товары создаются, существующие обновляются (сопоставление по артикулу, затем по штрихкоду). Пустые артикул и штрихкод создадутся автоматически. Заполненные ячейки характеристик заменяют значения, пустые — не трогают. Удобно выгрузить товары кнопкой «Excel» в каталоге, поправить и загрузить обратно.",
  receipt:
    "Из файла создаётся черновик оприходования на выбранный склад. Его можно проверить и провести. Одинаковые товары в разных строках складываются.",
  inventory:
    "Колонка «Факт» записывается в выбранную инвентаризацию. Пустой факт — товар не считали. Шаблон уже заполнен товарами ведомости.",
};

function csrf() {
  const m = document.cookie.match(/(?:^|;\s*)csrftoken=([^;]+)/);
  return m ? decodeURIComponent(m[1]) : "";
}

export default function ImportWizard({
  brand,
  isAdmin,
  initialKind,
  initialInventory,
  locations,
  categories,
  inventories,
}: {
  brand: string;
  isAdmin: boolean;
  initialKind: Kind;
  initialInventory?: number;
  locations: Location[];
  categories: Category[];
  inventories: InventoryListRow[];
}) {
  const [kind, setKind] = useState<Kind>(initialKind);
  const [location, setLocation] = useState<number | "">(locations.find((l) => l.kind === "warehouse")?.id ?? locations[0]?.id ?? "");
  const [inventory, setInventory] = useState<number | "">(initialInventory ?? inventories[0]?.id ?? "");
  const [category, setCategory] = useState<number | "">("");
  const [createCats, setCreateCats] = useState(false);
  const [comment, setComment] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [data, setData] = useState<PreviewData | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<"preview" | "commit" | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const api = `/api/b/${brand}/import/${kind}`;

  function reset(k?: Kind) {
    if (k) setKind(k);
    setFile(null);
    setData(null);
    setResult(null);
    setError("");
    if (input.current) input.current.value = "";
  }

  function options(): Record<string, string> {
    if (kind === "receipt") return { location: String(location), comment };
    if (kind === "inventory") return { inventory: String(inventory) };
    return { create_categories: String(createCats) };
  }

  async function send(step: "preview" | "commit") {
    setBusy(step);
    setError("");
    await ensureCsrf();
    let body: BodyInit;
    const headers: Record<string, string> = { "X-CSRFToken": csrf() };
    if (step === "preview") {
      const fd = new FormData();
      fd.append("file", file!);
      for (const [k, v] of Object.entries(options())) fd.append(k, v);
      body = fd;
    } else {
      headers["Content-Type"] = "application/json";
      body = JSON.stringify({ token: data!.token, ...options() });
    }
    try {
      const res = await fetch(`${api}/${step}/`, { method: "POST", body, headers, credentials: "same-origin" });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        const msg = json.detail || Object.values(json).flat().find((v) => typeof v === "string") || `Ошибка ${res.status}`;
        setError(String(msg));
        toast.error(String(msg));
        return;
      }
      if (step === "preview") setData(json);
      else {
        setResult(json);
        setData(null);
        toast.success(
          kind === "products"
            ? `Загружено: создано ${json.created}, обновлено ${json.updated}`
            : kind === "receipt"
              ? `Создан черновик оприходования ${json.number}`
              : `Факт записан в ${json.number}`,
        );
      }
    } catch {
      setError("Нет связи с сервером.");
    } finally {
      setBusy(null);
    }
  }

  const templateHref =
    kind === "products"
      ? `/api/b/${brand}/export/products-template/${category ? `?category=${category}` : ""}`
      : kind === "receipt"
        ? `/api/b/${brand}/import/receipt/template/`
        : inventory
          ? `/api/b/${brand}/import/inventory/template/?inventory=${inventory}`
          : "";
  const kinds: Kind[] = isAdmin ? ["products", "receipt", "inventory"] : ["receipt", "inventory"];
  const canPreview = !!file && (kind !== "receipt" || !!location) && (kind !== "inventory" || !!inventory);

  return (
    <>
      <nav className="tabs doc-tabs" aria-label="Что загружаем">
        {kinds.map((k) => (
          <button key={k} type="button" className="tab tab-btn" aria-current={kind === k ? "page" : undefined} onClick={() => reset(k)}>
            {TITLES[k]}
          </button>
        ))}
      </nav>

      <div className="import-grid">
        <section className="panel">
          <div className="panel-head">
            <h2>1. Шаблон и параметры</h2>
          </div>
          <div className="panel-body">
            <p className="muted" style={{ marginTop: 0, fontSize: 14 }}>
              {HINTS[kind]}
            </p>
            <div className="form-grid">
              {kind === "products" && (
                <>
                  <label className="field">
                    <span>Колонки характеристик в шаблоне</span>
                    <select className="select" value={category} onChange={(e) => setCategory(e.target.value ? Number(e.target.value) : "")}>
                      <option value="">все характеристики</option>
                      {flattenTree(categories).map((c) => (
                        <option key={c.id} value={c.id}>
                          {"  ".repeat(c.depth)}
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <div className="field" style={{ justifyContent: "flex-end" }}>
                    <label className="check">
                      <input type="checkbox" checked={createCats} onChange={(e) => setCreateCats(e.target.checked)} />
                      Создавать недостающие категории
                    </label>
                  </div>
                </>
              )}
              {kind === "receipt" && (
                <>
                  <label className="field">
                    <span>Куда оприходовать</span>
                    <select className="select" value={location} onChange={(e) => setLocation(Number(e.target.value))}>
                      {locations.map((l) => (
                        <option key={l.id} value={l.id}>
                          {l.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="field">
                    <span>Комментарий к документу</span>
                    <input className="input" value={comment} placeholder="Например: поставка от 18.10" onChange={(e) => setComment(e.target.value)} />
                  </label>
                </>
              )}
              {kind === "inventory" && (
                <label className="field wide">
                  <span>Инвентаризация</span>
                  {inventories.length === 0 ? (
                    <small>
                      Нет инвентаризаций в работе.{" "}
                      <Link className="row-link" href={`/b/${brand}/docs/inventories/new`}>
                        Создать
                      </Link>
                    </small>
                  ) : (
                    <select className="select" value={inventory} onChange={(e) => setInventory(Number(e.target.value))}>
                      {inventories.map((i) => (
                        <option key={i.id} value={i.id}>
                          {i.number} — {i.location_name}, {i.mode_display.toLowerCase()}, посчитано {i.counted_count} из {i.lines_count}
                        </option>
                      ))}
                    </select>
                  )}
                </label>
              )}
            </div>
            {templateHref && (
              <a className="btn" href={templateHref} download style={{ marginTop: 14 }}>
                <FileDown /> Скачать шаблон
              </a>
            )}
          </div>
        </section>

        <section className="panel">
          <div className="panel-head">
            <h2>2. Файл</h2>
          </div>
          <div className="panel-body">
            <label className={`dropzone${file ? " has-file" : ""}`}>
              <Upload aria-hidden />
              <span>{file ? file.name : "Выберите файл .xlsx или перетащите его сюда"}</span>
              <small>до 10 МБ, до 20 000 строк</small>
              <input
                ref={input}
                type="file"
                accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                onChange={(e) => {
                  setFile(e.target.files?.[0] ?? null);
                  setData(null);
                  setResult(null);
                  setError("");
                }}
              />
            </label>
            <div className="form-actions" style={{ justifyContent: "flex-start" }}>
              <button type="button" className="btn btn-primary" disabled={!canPreview || !!busy} onClick={() => send("preview")}>
                {busy === "preview" ? "Проверяем…" : "Проверить файл"}
              </button>
            </div>
          </div>
        </section>
      </div>

      <FormError message={error} />

      {data && (
        <section className="panel" style={{ marginTop: 16 }}>
          <div className="panel-head">
            <h2>3. Проверка</h2>
            <span className="faint" style={{ fontSize: 13 }}>
              Ничего ещё не изменено
            </span>
          </div>
          <div className="panel-body">
            <div className="kv" style={{ marginBottom: 14 }}>
              {kind === "products" ? (
                <>
                  <div>
                    <div className="label">Будет создано</div>
                    <div className="value text-ok">{data.counts.create ?? 0}</div>
                  </div>
                  <div>
                    <div className="label">Будет обновлено</div>
                    <div className="value">{data.counts.update ?? 0}</div>
                  </div>
                  {data.counts.unchanged ? (
                    <div>
                      <div className="label">Без изменений</div>
                      <div className="value faint">{data.counts.unchanged}</div>
                    </div>
                  ) : null}
                  {data.counts.new_categories ? (
                    <div>
                      <div className="label">Новых категорий</div>
                      <div className="value">{data.counts.new_categories}</div>
                    </div>
                  ) : null}
                </>
              ) : (
                <>
                  <div>
                    <div className="label">Позиций</div>
                    <div className="value">{data.counts.lines ?? 0}</div>
                  </div>
                  <div>
                    <div className="label">Количество</div>
                    <div className="value">{fmtNumber(data.counts.quantity ?? 0)}</div>
                  </div>
                </>
              )}
              <div>
                <div className="label">Строк с ошибками</div>
                <div className={`value${data.errors_total ? " text-danger" : ""}`}>{data.errors_total}</div>
              </div>
            </div>

            {data.errors_total > 0 && (
              <details className="filters-box" open style={{ marginBottom: 14 }}>
                <summary className="label">Ошибки — эти строки будут пропущены</summary>
                <div className="table-wrap" style={{ maxHeight: 280, overflowY: "auto", marginTop: 6 }}>
                  <table className="table">
                    <tbody>
                      {data.errors.map((e, i) => (
                        <tr key={i}>
                          <td className="num faint" style={{ width: 90 }}>
                            {e.row ? `строка ${e.row}` : "файл"}
                          </td>
                          <td className="text-danger">{e.message}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {data.errors_total > data.errors.length && <p className="faint" style={{ fontSize: 13 }}>Показаны первые {data.errors.length} из {data.errors_total}.</p>}
              </details>
            )}
            {data.warnings.length > 0 && (
              <ul className="shortage-list muted" style={{ marginBottom: 14 }}>
                {data.warnings.map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
            )}

            {data.preview.length > 0 && (
              <div className="table-wrap" style={{ maxHeight: 360, overflowY: "auto" }}>
                <table className="table">
                  <thead>
                    {kind === "products" ? (
                      <tr>
                        <th>Строка</th>
                        <th>Действие</th>
                        <th>Артикул</th>
                        <th>Наименование</th>
                        <th>Категория</th>
                        <th className="r">Цена</th>
                      </tr>
                    ) : (
                      <tr>
                        <th>Строка</th>
                        <th>Артикул</th>
                        <th>Наименование</th>
                        <th className="r">{kind === "receipt" ? "Количество" : "Факт"}</th>
                      </tr>
                    )}
                  </thead>
                  <tbody>
                    {data.preview.map((r, i) =>
                      kind === "products" ? (
                        <tr key={i}>
                          <td className="num faint">{r.row}</td>
                          <td>{r.action === "create" ? <span className="stamp stamp-ok">Новый</span> : <span className="stamp stamp-info">Обновить</span>}</td>
                          <td className="num">{r.sku}</td>
                          <td>{r.name}</td>
                          <td className="muted">{r.category}</td>
                          <td className="r num">{fmtMoney(r.price)}</td>
                        </tr>
                      ) : (
                        <tr key={i}>
                          <td className="num faint">{r.row}</td>
                          <td className="num">{r.sku}</td>
                          <td>{r.name}</td>
                          <td className="r num">
                            {fmtNumber(r.quantity)} <span className="faint">{r.unit}</span>
                          </td>
                        </tr>
                      ),
                    )}
                  </tbody>
                </table>
              </div>
            )}
            {data.preview.length >= 50 && <p className="faint" style={{ fontSize: 13 }}>Показаны первые 50 строк.</p>}

            <div className="form-actions">
              <button type="button" className="btn btn-ghost" onClick={() => reset()}>
                Отмена
              </button>
              <button type="button" className="btn btn-primary" disabled={!data.valid || !!busy} onClick={() => send("commit")}>
                {busy === "commit" ? "Загружаем…" : `Загрузить ${data.valid} ${kind === "products" ? "товаров" : "позиций"}`}
                {data.errors_total > 0 && `, пропустить ${data.errors_total}`}
              </button>
            </div>
          </div>
        </section>
      )}

      {result && (
        <section className="panel pos-done" style={{ marginTop: 16 }}>
          <div className="panel-body">
            <span className="label">Загружено</span>
            {kind === "products" ? (
              <p style={{ margin: "6px 0 12px" }}>
                Создано товаров: <span className="num">{result.created}</span>, обновлено: <span className="num">{result.updated}</span>
                {Number(result.skipped) > 0 && `, пропущено строк с ошибками: ${result.skipped}`}.
              </p>
            ) : kind === "receipt" ? (
              <p style={{ margin: "6px 0 12px" }}>
                Создан черновик оприходования <span className="num">{result.number}</span> на {result.lines} поз. Проверьте его и проведите.
              </p>
            ) : (
              <p style={{ margin: "6px 0 12px" }}>
                В инвентаризацию <span className="num">{result.number}</span> записан факт: обновлено {result.updated}, добавлено {result.added} поз.
              </p>
            )}
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              {kind === "products" && (
                <Link className="btn btn-primary" href={`/b/${brand}/products?ordering=-updated_at`}>
                  Открыть каталог
                </Link>
              )}
              {kind === "receipt" && (
                <Link className="btn btn-primary" href={`/b/${brand}/docs/receipts/${result.document}`}>
                  Открыть документ
                </Link>
              )}
              {kind === "inventory" && (
                <Link className="btn btn-primary" href={`/b/${brand}/docs/inventories/${result.document}`}>
                  Открыть инвентаризацию
                </Link>
              )}
              <button type="button" className="btn" onClick={() => reset()}>
                Загрузить ещё
              </button>
            </div>
          </div>
        </section>
      )}
    </>
  );
}
