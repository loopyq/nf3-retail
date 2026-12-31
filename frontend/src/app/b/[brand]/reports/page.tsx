import Link from "next/link";
import { REPORTS } from "@/lib/reports";

export const metadata = { title: "Отчёты" };

export default async function ReportsIndex({ params }: { params: Promise<{ brand: string }> }) {
  const { brand } = await params;
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Отчёты</h1>
          <p>Продажи, движение и остатки товара. Даты — в часовом поясе бренда.</p>
        </div>
      </div>
      <div className="report-cards">
        {REPORTS.map((r) => (
          <Link key={r.slug} href={`/b/${brand}/reports/${r.slug}`} className="report-card">
            <strong>{r.title}</strong>
            <span>{r.hint}</span>
          </Link>
        ))}
      </div>
    </>
  );
}
