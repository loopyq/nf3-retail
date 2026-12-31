"use client";

import { Undo2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import FormError from "@/components/FormError";
import Modal from "@/components/Modal";
import { ApiError, clientApi } from "@/lib/client-api";
import { fmtMoney, fmtNumber } from "@/lib/format";
import type { PaymentMethod, Sale, SaleReturn } from "@/lib/types";
import { PAYMENT_LABEL, RETURN_REASONS } from "@/lib/types";
import { errorText, toast } from "@/lib/toast";

const num = (v: string) => Number((v || "0").replace(",", ".").replace(/\s/g, "")) || 0;

export default function SaleActions({ brand, sale, canReturn, isAdmin }: { brand: string; sale: Sale; canReturn: boolean; isAdmin: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [qty, setQty] = useState<Record<number, string>>({});
  const [reason, setReason] = useState("changed_mind");
  const [payment, setPayment] = useState<PaymentMethod>(sale.payment_method);
  const [comment, setComment] = useState("");
  const [error, setError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);

  const rows = sale.lines.map((l) => {
    const left = Number(l.quantity) - Number(l.returned);
    const q = num(qty[l.product] ?? "");
    const unitAmount = Number(l.amount) / Number(l.quantity);
    return { l, left, q, sum: Math.round(unitAmount * q * 100) / 100, bad: q < 0 || q > left };
  });
  const total = rows.reduce((s, r) => s + r.sum, 0);
  const invalid = rows.some((r) => r.bad) || !rows.some((r) => r.q > 0);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const ret = await clientApi<SaleReturn>(`/b/${brand}/returns/`, {
        method: "POST",
        body: {
          sale: sale.id,
          reason,
          payment_method: payment,
          comment,
          lines: rows.filter((r) => r.q > 0).map((r) => ({ product: r.l.product, quantity: String(r.q) })),
        },
      });
      setOpen(false);
      toast.next("success", `Возврат ${ret.number} оформлен: ${fmtMoney(ret.total)}`);
      router.push(`/b/${brand}/sales/returns/${ret.id}`);
      router.refresh();
    } catch (err) {
      setError(err instanceof ApiError ? err : new ApiError(0, null));
      setBusy(false);
    }
  }

  async function cancel() {
    if (!confirm(`Отменить продажу ${sale.number}? Товар вернётся на остаток точки, выручка уйдёт из отчётов.`)) return;
    setBusy(true);
    try {
      await clientApi(`/b/${brand}/sales/${sale.id}/cancel/`, { method: "POST" });
      toast.success(`Продажа ${sale.number} отменена — товар вернулся на точку`);
      router.refresh();
    } catch (err) {
      toast.error(errorText(err, "Не удалось отменить продажу."));
    } finally {
      setBusy(false);
    }
  }

  const lineErr = error?.nested("lines") ?? {};

  return (
    <>
      <div className="form-actions" style={{ justifyContent: "flex-start" }}>
        {canReturn && (
          <button type="button" className="btn btn-primary" onClick={() => setOpen(true)}>
            <Undo2 /> Оформить возврат
          </button>
        )}
        {isAdmin && sale.status === "posted" && (
          <button type="button" className="btn btn-ghost btn-danger" onClick={cancel} disabled={busy}>
            Отменить продажу
          </button>
        )}
      </div>

      <Modal open={open} title={`Возврат по чеку ${sale.number}`} onClose={() => setOpen(false)}>
        <form onSubmit={submit} noValidate>
          <FormError message={error?.message} />
          <div className="table-wrap" style={{ marginBottom: 14 }}>
            <table className="table">
              <thead>
                <tr>
                  <th>Товар</th>
                  <th className="r">Можно вернуть</th>
                  <th className="r" style={{ width: 120 }}>
                    Возврат
                  </th>
                  <th className="r">Сумма</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(({ l, left, sum, bad }) => (
                  <tr key={l.product} className={left <= 0 ? "row-off" : undefined}>
                    <td>
                      {l.name}
                      {lineErr[String(l.product)] && <div className="error" style={{ fontSize: 12.5 }}>{lineErr[String(l.product)]}</div>}
                    </td>
                    <td className="r num">
                      {fmtNumber(left)} <span className="faint">{l.unit_display}</span>
                    </td>
                    <td className="r">
                      <input
                        className="input num qty-input"
                        style={{ width: 96 }}
                        inputMode="decimal"
                        placeholder="0"
                        disabled={left <= 0}
                        value={qty[l.product] ?? ""}
                        aria-invalid={bad}
                        aria-label={`Вернуть: ${l.name}`}
                        onChange={(e) => setQty((m) => ({ ...m, [l.product]: e.target.value }))}
                      />
                    </td>
                    <td className="r num">{sum ? fmtMoney(sum) : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            style={{ marginBottom: 12 }}
            onClick={() => setQty(Object.fromEntries(rows.map((r) => [r.l.product, r.left > 0 ? String(r.left) : ""])))}
          >
            Вернуть всё
          </button>
          <div className="form-grid">
            <label className="field">
              <span>Причина</span>
              <select className="select" value={reason} onChange={(e) => setReason(e.target.value)}>
                {RETURN_REASONS.map((r) => (
                  <option key={r.value} value={r.value}>
                    {r.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>Как вернуть деньги</span>
              <select className="select" value={payment} onChange={(e) => setPayment(e.target.value as PaymentMethod)}>
                {(Object.keys(PAYMENT_LABEL) as PaymentMethod[]).map((m) => (
                  <option key={m} value={m}>
                    {PAYMENT_LABEL[m]}
                  </option>
                ))}
              </select>
            </label>
            <label className="field wide">
              <span>Комментарий</span>
              <input className="input" value={comment} onChange={(e) => setComment(e.target.value)} />
            </label>
          </div>
          <div className="form-actions">
            <span style={{ marginRight: "auto", alignSelf: "center" }}>
              К возврату <span className="num" style={{ fontWeight: 600 }}>{fmtMoney(total)}</span>
            </span>
            <button type="button" className="btn btn-ghost" onClick={() => setOpen(false)}>
              Отмена
            </button>
            <button type="submit" className="btn btn-primary" disabled={busy || invalid}>
              {busy ? "Оформляем…" : "Оформить возврат"}
            </button>
          </div>
          <p className="faint" style={{ fontSize: 13, margin: "6px 0 0" }}>
            Товар вернётся на остаток «{sale.location_name}». Сумма считается с учётом скидки в чеке.
          </p>
        </form>
      </Modal>
    </>
  );
}
