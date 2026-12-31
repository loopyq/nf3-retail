"use client";

import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

// Одна серия — один цвет (янтарный акцент), легенда не нужна: что показано, говорит заголовок.
// Тонкие столбики ≤ 24px, скругление 4px только на конце, сетка — волосяная и приглушённая.

export type BarDatum = { label: string; value: number; hint?: string };

const compact = new Intl.NumberFormat("ru-RU", { notation: "compact", maximumFractionDigits: 1 });
const full = new Intl.NumberFormat("ru-RU", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function TooltipBox({ active, payload, unit }: { active?: boolean; payload?: { payload: BarDatum }[]; unit?: string }) {
  if (!active || !payload?.length) return null;
  const d = payload[0].payload;
  return (
    <div className="chart-tip">
      <div className="chart-tip-label">{d.hint ?? d.label}</div>
      <div className="num">
        {full.format(d.value)}
        {unit && <span className="faint"> {unit}</span>}
      </div>
    </div>
  );
}

export default function BarSeries({
  data,
  orientation = "columns",
  height = 240,
  unit = "₽",
  ariaLabel,
}: {
  data: BarDatum[];
  orientation?: "columns" | "bars";
  height?: number;
  unit?: string;
  ariaLabel: string;
}) {
  const horizontal = orientation === "bars";
  const h = horizontal ? Math.max(120, data.length * 30 + 40) : height;
  return (
    <div className="chart" role="img" aria-label={ariaLabel} style={{ height: h }}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart
          data={data}
          layout={horizontal ? "vertical" : "horizontal"}
          margin={{ top: 8, right: 16, bottom: 4, left: horizontal ? 8 : 0 }}
          barCategoryGap={horizontal ? 6 : 2}
        >
          <CartesianGrid stroke="var(--line)" strokeWidth={1} vertical={horizontal} horizontal={!horizontal} />
          {horizontal ? (
            <>
              <XAxis type="number" tickFormatter={(v) => compact.format(v)} tick={{ fill: "var(--text-3)", fontSize: 12 }} axisLine={false} tickLine={false} />
              <YAxis
                type="category"
                dataKey="label"
                width={170}
                tick={{ fill: "var(--text-2)", fontSize: 12.5 }}
                axisLine={false}
                tickLine={false}
                interval={0}
              />
            </>
          ) : (
            <>
              <XAxis dataKey="label" tick={{ fill: "var(--text-3)", fontSize: 12 }} axisLine={{ stroke: "var(--line-strong)" }} tickLine={false} minTickGap={12} />
              <YAxis tickFormatter={(v) => compact.format(v)} tick={{ fill: "var(--text-3)", fontSize: 12 }} axisLine={false} tickLine={false} width={70} />
            </>
          )}
          <Tooltip content={<TooltipBox unit={unit} />} cursor={{ fill: "rgba(255,255,255,0.04)" }} isAnimationActive={false} />
          <Bar
            dataKey="value"
            fill="var(--accent)"
            maxBarSize={24}
            radius={horizontal ? [0, 4, 4, 0] : [4, 4, 0, 0]}
            isAnimationActive={false}
            activeBar={{ fill: "var(--accent-hover)" }}
          />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
