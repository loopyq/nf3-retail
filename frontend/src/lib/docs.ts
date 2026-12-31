// Типы складских документов: адрес в API, названия, какие поля шапки нужны.

export type DocKind = "receipts" | "writeoffs" | "transfers" | "inventories";

export type DocConfig = {
  api: string;
  title: string; // «Оприходование»
  plural: string; // «Оприходования»
  createLabel: string; // «Новое оприходование»
  hint: string;
  mode: "single" | "transfer" | "inventory"; // один склад, пара «откуда → куда» или пересчёт
  sign: 1 | -1; // для одного склада: приход или расход
  locationLabel: string;
  statuses: { value: string; label: string }[];
  reasons?: { value: string; label: string }[];
};

const POSTED = [
  { value: "draft", label: "Черновики" },
  { value: "posted", label: "Проведённые" },
];

export const DOCS: Record<DocKind, DocConfig> = {
  receipts: {
    api: "receipts",
    title: "Оприходование",
    plural: "Оприходования",
    createLabel: "Новое оприходование",
    hint: "Приход товара на склад или точку: начальные остатки, поступление, найденный товар.",
    mode: "single",
    sign: 1,
    locationLabel: "Куда",
    statuses: POSTED,
  },
  writeoffs: {
    api: "writeoffs",
    title: "Списание",
    plural: "Списания",
    createLabel: "Новое списание",
    hint: "Расход товара со склада: порча и брак, утеря, истёкший срок, собственные нужды.",
    mode: "single",
    sign: -1,
    locationLabel: "Откуда",
    statuses: POSTED,
    reasons: [
      { value: "damage", label: "Порча, брак" },
      { value: "loss", label: "Утеря, недостача" },
      { value: "expired", label: "Истёк срок" },
      { value: "own_use", label: "Собственные нужды" },
      { value: "other", label: "Другое" },
    ],
  },
  transfers: {
    api: "transfers",
    title: "Перемещение",
    plural: "Перемещения",
    createLabel: "Новое перемещение",
    hint: "Передача товара между складами и точками: отправитель отгружает, получатель принимает фактическое количество.",
    mode: "transfer",
    sign: -1,
    locationLabel: "Откуда",
    statuses: [
      { value: "draft", label: "Черновики" },
      { value: "shipped", label: "В пути" },
      { value: "received", label: "Принятые" },
    ],
  },
  inventories: {
    api: "inventories",
    title: "Инвентаризация",
    plural: "Инвентаризации",
    createLabel: "Новая инвентаризация",
    hint: "Пересчёт товара на складе или точке. При проведении остатки выравниваются по факту, расхождения сохраняются в документе.",
    mode: "inventory",
    sign: 1,
    locationLabel: "Склад",
    statuses: [
      { value: "draft", label: "Идёт подсчёт" },
      { value: "posted", label: "Проведённые" },
    ],
  },
};

export const DOC_ORDER: DocKind[] = ["receipts", "transfers", "writeoffs", "inventories"];

export function isDocKind(v: string): v is DocKind {
  return v in DOCS;
}
