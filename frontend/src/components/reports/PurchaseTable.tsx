"use client";

import { PackagePlus } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { ApiError, clientApi } from "@/lib/client-api";
import { fmtMoney, fmtNumber } from "@/lib/format";
import { errorText, toast } from "@/lib/toast";

export type PurchaseRow = {
  product: number;
  sku: string;
  name: string;
  category: string;
  unit_display: string;
  price: string;
  sold: string;
  per_day: string;
  warehouses: string;
  stores: string;
  in_transit: string;
  store_mins: string;
  wh_min: string;
  days_left: number | null;
  order: string;
};

const WHOLE = new Set(["шт", "уп", "компл"]);
const num = (v: string) => Number((v || "0").replace(",", ".").replace(/\s/g, "")) || 0;

export default function PurchaseTable({
  brand,
  rows,
  warehouse,
  warehouseName,
  days,
}: {
  brand: string;
  rows: PurchaseRow[];
  warehouse: number | null;
  warehouseName: string | null;
  days: number;
}) {
  const [qty, setQty] = useState<Record<number, string>>(Object.fromEntries(rows.map((r) => [r.product, Number(r.order) ? fmtNumber(r.order).replace(/\s/g, "") : ""])));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [created, setCreated] = useState<{ id: number; number: string } | null>(null);

  const chosen = rows.map((r) => ({ r, q: num(qty[r.product]) })).filter((x) => x.q > 0);
  const total = chosen.reduce((s, x) => s + x.q * Number(x.r.price), 0);
  const invalid = chosen.some((x) => WHOLE.has(x.r.unit_display) && !Number.isInteger(x.q));

  async function createReceipt() {
    if (!warehouse) return;
    setBusy(true);
    setError("");
    try {
      const doc = await clientApi<{ id: number; number: string }>(`/b/${brand}/receipts/`, {
        method: "POST",
        body: {
          location: warehouse,
          comment: `Заказ поставщику от ${new Date().toLocaleDateString("ru-RU")}`,
          lines: chosen.map((x) => ({ product: x.r.product, quantity: String(x.q) })),
        },
      });
      setCreated(doc);
      toast.success(`Создан черновик оприходования ${doc.number}${warehouseName ? ` на «${warehouseName}»` : ""}`);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Не удалось создать документ.");
      toast.error(errorText(e, "Не удалось создать документ."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>Товар</th>
              <th className="r">Продано за {days} дн.</th>
              <th className="r">В день</th>
              <th className="r">Склады</th>
              <th className="r">Точки</th>
              <th className="r">В пути</th>
              <th className="r">Хватит</th>
              <th className="r" style={{ width: 130 }}>
                Заказать
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.product}>
                <td>
                  <Link className="row-link" href={`/b/${brand}/products/${r.product}`}>
                    {r.name}
                  </Link>
                  <div className="cell-sub">
                    <span className="num">{r.sku}</span> · {r.category}
                    {Number(r.store_mins) > 0 && ` · мин. точек ${fmtNumber(r.store_mins)}`}
                    {Number(r.wh_min) > 0 && ` · мин. складов ${fmtNumber(r.wh_min)}`}
                  </div>
                </td>
                <td className="r num">{Number(r.sold) ? fmtNumber(r.sold) : "—"}</td>
                <td className="r num muted">{Number(r.per_day) ? fmtNumber(r.per_day) : "—"}</td>
                <td className="r num">{fmtNumber(r.warehouses)}</td>
                <td className="r num muted">{fmtNumber(r.stores)}</td>
                <td className="r num faint">{Number(r.in_transit) ? fmtNumber(r.in_transit) : "—"}</td>
                <td className={`r num${r.days_left !== null && r.days_left < 7 ? " text-danger" : " muted"}`}>
                  {r.days_left === null ? "—" : `${r.days_left} дн.`}
                </td>
                <td className="r">
                  <input
                    className="input num qty-input"
                    style={{ width: 100 }}
                    inputMode="decimal"
                    placeholder="0"
                    value={qty[r.product] ?? ""}
                    aria-label={`Заказать: ${r.name}`}
                    onChange={(e) => setQty((m) => ({ ...m, [r.product]: e.target.value }))}
                  />
                  <span className="faint" style={{ fontSize: 12, marginLeft: 4 }}>
                    {r.unit_display}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="form-actions sticky-actions" style={{ justifyContent: "flex-start", alignItems: "center", zIndex: 4 }}>
        <span>
          К заказу <span className="num" style={{ fontWeight: 600 }}>{chosen.length}</span> поз.
          <span className="faint"> · в ценах продажи {fmtMoney(total)}</span>
        </span>
        {created ? (
          <span>
            Создан черновик{" "}
            <Link className="row-link num" href={`/b/${brand}/docs/receipts/${created.id}`}>
              {created.number}
            </Link>{" "}
            — проведите его, когда товар придёт.
          </span>
        ) : (
          <button type="button" className="btn btn-primary" disabled={!warehouse || !chosen.length || busy || invalid} onClick={createReceipt}>
            <PackagePlus /> {busy ? "Создаём…" : `Черновик оприходования на «${warehouseName ?? "склад"}»`}
          </button>
        )}
        {error && <span className="text-danger">{error}</span>}
      </div>
      <p className="faint" style={{ fontSize: 13, margin: "8px 0 0" }}>
        Кнопка «Excel» выгружает рекомендованные количества. Черновик оприходования создаётся по количествам из таблицы — его проводят, когда поставка
        пришла и сверена.
      </p>
    </>
  );
}
