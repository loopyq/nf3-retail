import Link from "next/link";
import AutoSubmit from "@/components/AutoSubmit";
import { fmtNumber } from "@/lib/format";
import { first, type SP } from "@/lib/query";
import { serverApi } from "@/lib/server-api";
import type { Location } from "@/lib/types";
import CreateReplenish from "./CreateReplenish";

export const metadata = { title: "Пополнение точки" };

type Row = { product: number; sku: string; name: string; unit_display: string; have: string; min: string; in_transit: string; need: string };
type Plan = {
  destination: number;
  destination_name: string;
  lines: (Row & { source: number; source_name: string; source_kind: string; quantity: string })[];
  uncovered: (Row & { missing: string })[];
};

export default async function ReplenishPage({ params, searchParams }: { params: Promise<{ brand: string }>; searchParams: Promise<SP> }) {
  const { brand } = await params;
  const sp = await searchParams;
  const locations = (await serverApi<Location[]>(`/b/${brand}/locations/`)).filter((l) => l.is_active);
  const stores = locations.filter((l) => l.kind === "store");
  const dest = Number(first(sp.destination)) || stores[0]?.id || locations[0]?.id;
  const source = first(sp.source);
  const plan = dest
    ? await serverApi<Plan>(`/b/${brand}/transfers/replenish/?destination=${dest}${source ? `&source=${source}` : ""}`)
    : null;
  const sources = plan ? [...new Set(plan.lines.map((l) => l.source_name))] : [];

  return (
    <>
      <nav className="crumbs" aria-label="Путь">
        <Link href={`/b/${brand}/stock`}>Остатки</Link>
        <span aria-hidden>/</span>
        <span>Пополнение точки</span>
      </nav>
      <div className="page-head">
        <div>
          <h1>Пополнение точки</h1>
          <p>
            Товары, которых на точке меньше минимального остатка, с учётом того, что уже едет. Откуда брать, подбирается по каждому товару: сначала склады,
            где он есть, затем другие точки — так, чтобы у них осталось не меньше их минимума и хотя бы одна штука.
          </p>
        </div>
      </div>

      <form id="replenish-form" method="get" className="filter-bar">
        <AutoSubmit formId="replenish-form" />
        <label className="field-inline">
          <span className="faint">Кого пополнить</span>
          <select className="select" name="destination" defaultValue={dest} aria-label="Кого пополнить">
            {stores.length > 0 && (
              <optgroup label="Точки продаж">
                {stores.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </optgroup>
            )}
            <optgroup label="Склады">
              {locations
                .filter((l) => l.kind === "warehouse")
                .map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
            </optgroup>
          </select>
        </label>
        <label className="field-inline">
          <span className="faint">Откуда</span>
          <select className="select" name="source" defaultValue={source} aria-label="Откуда брать">
            <option value="">Подобрать автоматически</option>
            {locations
              .filter((l) => l.id !== dest)
              .map((l) => (
                <option key={l.id} value={l.id}>
                  только {l.name}
                </option>
              ))}
          </select>
        </label>
        <button className="btn" type="submit">
          Показать
        </button>
      </form>

      {!plan ? (
        <div className="panel">
          <div className="empty">
            <p>Нет складов и точек.</p>
          </div>
        </div>
      ) : plan.lines.length === 0 && plan.uncovered.length === 0 ? (
        <div className="panel">
          <div className="empty">
            <h3>Пополнять нечего</h3>
            <p>
              На «{plan.destination_name}» всё не ниже минимальных остатков (с учётом того, что уже в пути). Минимумы задаются в карточке товара — «Остатки по
              складам».
            </p>
          </div>
        </div>
      ) : (
        <>
          {plan.lines.length > 0 && (
            <section className="panel">
              <div className="panel-head">
                <h2>Переместить на «{plan.destination_name}»</h2>
                <span className="faint" style={{ fontSize: 13 }}>
                  {sources.length} {sources.length === 1 ? "отправитель" : "отправителя"}: {sources.join(", ")}
                </span>
              </div>
              <table className="table">
                <thead>
                  <tr>
                    <th>Товар</th>
                    <th className="r">На точке</th>
                    <th className="r">Минимум</th>
                    <th className="r">Уже в пути</th>
                    <th className="r">Нужно</th>
                    <th>Откуда</th>
                    <th className="r">Переместить</th>
                  </tr>
                </thead>
                <tbody>
                  {plan.lines.map((l, i) => {
                    const repeat = i > 0 && plan.lines[i - 1].product === l.product;
                    return (
                      <tr key={`${l.product}-${l.source}`}>
                        <td>
                          {!repeat && (
                            <>
                              <Link className="row-link" href={`/b/${brand}/products/${l.product}`}>
                                {l.name}
                              </Link>
                              <div className="cell-sub num">{l.sku}</div>
                            </>
                          )}
                          {repeat && <span className="faint">и ещё</span>}
                        </td>
                        <td className="r num text-danger">{!repeat && fmtNumber(l.have)}</td>
                        <td className="r num muted">{!repeat && fmtNumber(l.min)}</td>
                        <td className="r num faint">{!repeat && (Number(l.in_transit) ? fmtNumber(l.in_transit) : "—")}</td>
                        <td className="r num">{!repeat && fmtNumber(l.need)}</td>
                        <td>
                          {l.source_name}
                          <div className="cell-sub">{l.source_kind === "warehouse" ? "склад" : "точка"}</div>
                        </td>
                        <td className="r num" style={{ fontWeight: 600 }}>
                          {fmtNumber(l.quantity)} <span className="faint" style={{ fontWeight: 400 }}>{l.unit_display}</span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <div className="panel-body sticky-actions" style={{ justifyContent: "flex-start", zIndex: 4 }}>
                <CreateReplenish brand={brand} destination={plan.destination} source={source || undefined} drafts={sources.length} />
              </div>
            </section>
          )}

          {plan.uncovered.length > 0 && (
            <section className="panel" style={{ marginTop: 16 }}>
              <div className="panel-head">
                <h2>Нигде нет — нужно закупить</h2>
                <span className="faint" style={{ fontSize: 13 }}>
                  {source ? "у выбранного отправителя не хватает" : "ни на складах, ни на других точках нет свободного остатка"}
                </span>
              </div>
              <table className="table">
                <thead>
                  <tr>
                    <th>Товар</th>
                    <th className="r">На точке</th>
                    <th className="r">Минимум</th>
                    <th className="r">Уже в пути</th>
                    <th className="r">Не хватает</th>
                  </tr>
                </thead>
                <tbody>
                  {plan.uncovered.map((l) => (
                    <tr key={l.product}>
                      <td>
                        <Link className="row-link" href={`/b/${brand}/products/${l.product}`}>
                          {l.name}
                        </Link>
                        <div className="cell-sub num">{l.sku}</div>
                      </td>
                      <td className="r num text-danger">{fmtNumber(l.have)}</td>
                      <td className="r num muted">{fmtNumber(l.min)}</td>
                      <td className="r num faint">{Number(l.in_transit) ? fmtNumber(l.in_transit) : "—"}</td>
                      <td className="r num" style={{ fontWeight: 600 }}>
                        {fmtNumber(l.missing)} <span className="faint" style={{ fontWeight: 400 }}>{l.unit_display}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}
        </>
      )}
    </>
  );
}
