import {
  ArrowRightLeft,
  ChartColumn,
  ClipboardCheck,
  FileSpreadsheet,
  Layers,
  Mail,
  PackagePlus,
  Percent,
  ShoppingCart,
  Store,
  Truck,
  Undo2,
  Warehouse,
} from "lucide-react";
import LoginForm from "@/app/login/LoginForm";
import DemoButtons from "./DemoButtons";
import MovementDemo from "./MovementDemo";
import "./landing.css";

// Возможности сгруппированы по тому, кто ими пользуется: так человек сразу находит «своё».
const ROLES = [
  {
    who: "Склад",
    icon: Warehouse,
    items: [
      { icon: PackagePlus, title: "Приход и списание", text: "Начальные остатки, поставки, брак" },
      { icon: ArrowRightLeft, title: "Перемещения в два шага", text: "Отправили — в пути — приняли по факту" },
      { icon: ClipboardCheck, title: "Инвентаризация", text: "Пересчёт сканером, расхождения сразу видны" },
    ],
  },
  {
    who: "Точка продаж",
    icon: Store,
    items: [
      { icon: ShoppingCart, title: "Продажа без кассы", text: "Сканируете товар — чек готов" },
      { icon: Percent, title: "Скидка и смешанная оплата", text: "Часть картой, часть наличными, скидка с причиной" },
      { icon: Undo2, title: "Возвраты", text: "По чеку, товар сам вернётся в остаток" },
    ],
  },
  {
    who: "Владелец",
    icon: Layers,
    items: [
      { icon: ChartColumn, title: "Отчёты", text: "Выручка, оборот, остатки в деньгах, скидки" },
      { icon: Truck, title: "Что заказать и чем пополнить", text: "Система сама подскажет, откуда везти" },
      { icon: FileSpreadsheet, title: "Excel туда и обратно", text: "Загрузка каталога и выгрузка любой таблицы" },
    ],
  },
];

const CONTACTS = [{ icon: Mail, label: "Email", value: "demo@example.org", href: "mailto:demo@example.org" }];

// Штрихкод EAN-13 для макета телефона — настоящий, его можно отсканировать.
function ean13Bits(code: string) {
  const L = ["0001101", "0011001", "0010011", "0111101", "0100011", "0110001", "0101111", "0111011", "0110111", "0001011"];
  const G = ["0100111", "0110011", "0011011", "0100001", "0011101", "0111001", "0000101", "0010001", "0001001", "0010111"];
  const R = ["1110010", "1100110", "1101100", "1000010", "1011100", "1001110", "1010000", "1000100", "1001000", "1110100"];
  const P = ["LLLLLL", "LLGLGG", "LLGGLG", "LLGGGL", "LGLLGG", "LGGLLG", "LGGGLL", "LGLGLG", "LGLGGL", "LGGLGL"];
  const d = code.split("").map(Number);
  let bits = "101";
  d.slice(1, 7).forEach((c, i) => (bits += (P[d[0]][i] === "L" ? L : G)[c]));
  bits += "01010";
  d.slice(7).forEach((c) => (bits += R[c]));
  return bits + "101";
}

function Barcode({ code }: { code: string }) {
  const bits = ean13Bits(code);
  return (
    <svg className="lp-barcode" viewBox={`0 0 ${bits.length + 14} 60`} preserveAspectRatio="none" aria-hidden>
      {bits.split("").map((b, i) => (b === "1" ? <rect key={i} x={i + 7} y="0" width="1" height="60" /> : null))}
    </svg>
  );
}

export default function Landing({ demo }: { demo: Record<string, boolean> }) {
  const hasDemo = Object.values(demo).some(Boolean);
  return (
    <div className="lp">
      <header className="lp-top">
        <div className="wordmark">
          <b>nf3</b> учёт
        </div>
        <nav className="lp-top-nav">
          <a className="btn btn-ghost btn-sm" href="#tester">
            Стать тестером
          </a>
          <a className="btn btn-ghost btn-sm" href="#vhod">
            Войти
          </a>
        </nav>
      </header>

      <section className="lp-hero">
        <div className="lp-hero-copy">
          <p className="lp-label">Учёт для своих магазинов</p>
          <h1>
            Сколько товара, <span>где он</span> и куда едет
          </h1>
          <p className="lp-lead">Склады, точки, перемещения, инвентаризация и продажи — в одном окне браузера. На компьютере и на телефоне.</p>
          <div className="lp-cta">
            <a className="btn btn-primary" href="#vhod">
              {hasDemo ? "Попробовать демо" : "Войти"}
            </a>
            {hasDemo && (
              <a className="btn btn-ghost" href="#vhod">
                У меня есть логин
              </a>
            )}
          </div>
        </div>
        <MovementDemo />
      </section>

      <section className="lp-roles" aria-labelledby="lp-roles-h">
        <h2 id="lp-roles-h" className="lp-h2">
          Каждому — своё
        </h2>
        <div className="lp-roles-grid">
          {ROLES.map((r) => (
            <div key={r.who} className="lp-role-col">
              <h3>
                <r.icon aria-hidden /> {r.who}
              </h3>
              <ul>
                {r.items.map((it) => (
                  <li key={it.title}>
                    <it.icon aria-hidden />
                    <div>
                      <strong>{it.title}</strong>
                      <span>{it.text}</span>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </section>

      <section className="lp-phone-band">
        <div className="lp-phone" aria-hidden>
          <div className="lp-phone-screen">
            <div className="lp-viewfinder">
              <Barcode code="2000000000053" />
            </div>
            <div className="lp-phone-read">
              <span className="lp-dot" /> Считано <span className="lp-mono">2000000000053</span>
            </div>
            <div className="lp-phone-line">
              <span>Кружка 350 мл</span>
              <span className="lp-mono">490,00</span>
            </div>
            <div className="lp-phone-line is-new">
              <span>Джемпер тонкий</span>
              <span className="lp-mono">1 990,00</span>
            </div>
            <div className="lp-phone-total">
              <span>Итого</span>
              <span className="lp-mono">2 480,00</span>
            </div>
          </div>
        </div>
        <div className="lp-phone-copy">
          <h2 className="lp-h2">Телефон вместо сканера</h2>
          <p>Камера телефона читает штрихкоды прямо на сайте. Пищит, вибрирует и добавляет товар в чек, приёмку или пересчёт — подряд, без лишних нажатий.</p>
          <dl className="lp-facts">
            <div>
              <dt>Без приложений</dt>
              <dd>Работает в браузере на Android и iPhone</dd>
            </div>
            <div>
              <dt>Свои штрихкоды</dt>
              <dd>Система сама выдаёт артикул и EAN-13 новому товару</dd>
            </div>
            <div>
              <dt>Обычный сканер</dt>
              <dd>Тоже подходит — подключается как клавиатура</dd>
            </div>
          </dl>
        </div>
      </section>

      <section className="lp-brands">
        <p>
          <strong>Несколько бизнесов — без путаницы.</strong> У каждого бренда свои товары, склады, сотрудники и отчёты; один бренд никогда не видит другой.
        </p>
      </section>

      <section className="lp-enter" id="vhod" aria-labelledby="lp-enter-h">
        <h2 id="lp-enter-h" className="lp-h2">
          {hasDemo ? "Попробуйте или войдите" : "Вход"}
        </h2>
        <div className={`lp-enter-grid${hasDemo ? "" : " is-single"}`}>
          {hasDemo && (
            <div className="lp-card">
              <h3>Демо-бренд</h3>
              <p className="lp-muted">Готовые склады, точки, товары и продажи. Пароль не нужен.</p>
              <DemoButtons available={demo} />
              <p className="lp-fine">Демо общее: изменения увидят и другие гости.</p>
            </div>
          )}
          <div className="lp-card lp-card-login">
            <h3>Вход для сотрудников</h3>
            <LoginForm next="/" autoFocus={false} />
          </div>
        </div>
      </section>

      <section className="lp-tester" id="tester" aria-labelledby="lp-tester-h">
        <div className="lp-tester-copy">
          <h2 id="lp-tester-h" className="lp-h2">
            Хотите стать тестером?
          </h2>
          <p>Заведём бренд под ваш магазин, перенесём каталог из Excel и выслушаем, чего не хватает в работе. Напишите или позвоните — как удобнее.</p>
        </div>
        <ul className="lp-contacts">
          {CONTACTS.map((c) => (
            <li key={c.label}>
              <a href={c.href} {...(c.href.startsWith("http") ? { target: "_blank", rel: "noopener noreferrer" } : {})}>
                <c.icon aria-hidden />
                <span>
                  <small>{c.label}</small>
                  <strong>{c.value}</strong>
                </span>
              </a>
            </li>
          ))}
        </ul>
      </section>

      <footer className="lp-foot">
        <span className="wordmark">
          <b>nf3</b> учёт
        </span>
        <span>Доступ выдаёт администратор бренда</span>
      </footer>
    </div>
  );
}
