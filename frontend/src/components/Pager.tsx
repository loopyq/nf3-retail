import Link from "next/link";

export default function Pager({
  page,
  count,
  pageSize,
  href,
}: {
  page: number;
  count: number;
  pageSize: number;
  href: (page: number) => string;
}) {
  const pages = Math.max(1, Math.ceil(count / pageSize));
  if (pages <= 1) return null;
  return (
    <nav className="pager" aria-label="Страницы">
      {page > 1 ? (
        <Link className="btn btn-sm" href={href(page - 1)}>
          Назад
        </Link>
      ) : (
        <span />
      )}
      <span className="muted" style={{ fontSize: 14 }}>
        Страница <span className="num">{page}</span> из <span className="num">{pages}</span>
      </span>
      {page < pages ? (
        <Link className="btn btn-sm" href={href(page + 1)}>
          Дальше
        </Link>
      ) : (
        <span />
      )}
    </nav>
  );
}
