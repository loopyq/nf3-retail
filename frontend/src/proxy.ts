import { NextResponse, type NextRequest } from "next/server";

// Быстрая проверка: без cookie сессии — сразу на вход. Настоящая проверка сессии и прав — в Django.
export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  // «/» без сессии — главная-презентация с входом и демо
  if (pathname === "/" || pathname === "/login" || request.cookies.has("sessionid")) return NextResponse.next();
  const url = new URL("/login", request.url);
  url.searchParams.set("next", pathname + search);
  return NextResponse.redirect(url);
}

export const config = {
  // файлы для поисковиков и соцсетей должны открываться без входа
  matcher: ["/((?!api|_next|django-admin|static|favicon.ico|robots.txt|sitemap.xml|og.png|icon.svg|apple-icon.png).*)"],
};
