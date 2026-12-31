import Link from "next/link";
import { DOC_ORDER, DOCS, type DocKind } from "@/lib/docs";

export default function DocTabs({ brand, active }: { brand: string; active: DocKind }) {
  return (
    <nav className="tabs doc-tabs" aria-label="Виды документов">
      {DOC_ORDER.map((k) => (
        <Link key={k} href={`/b/${brand}/docs/${k}`} className="tab" aria-current={k === active ? "page" : undefined}>
          {DOCS[k].plural}
        </Link>
      ))}
    </nav>
  );
}
