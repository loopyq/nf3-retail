export type Role = "admin" | "employee";

export type BrandRef = { slug: string; name: string; role: Role; timezone: string };

export type Me = {
  id: number;
  username: string;
  full_name: string;
  is_superuser: boolean;
  brands: BrandRef[];
};

export type LocationKind = "warehouse" | "store";

export type Location = {
  id: number;
  kind: LocationKind;
  kind_display: string;
  code: string;
  name: string;
  address: string;
  is_active: boolean;
  sort_order: number;
};

export type Member = {
  id: number;
  username: string;
  first_name: string;
  last_name: string;
  role: Role;
  role_display: string;
  is_active: boolean;
  last_login: string | null;
  created_at: string;
};

export type Page<T> = { count: number; next: string | null; previous: string | null; results: T[] };

export const ROLE_LABEL: Record<Role, string> = { admin: "Администратор", employee: "Сотрудник" };

// ---------- каталог ----------

export type AttrType = "string" | "number" | "bool" | "choice";

export type Attribute = {
  id: number;
  code: string;
  name: string;
  type: AttrType;
  type_display: string;
  unit: string;
  is_filterable: boolean;
  sort_order: number;
  options: string[];
  categories_count: number;
};

export type Category = {
  id: number;
  name: string;
  slug: string;
  parent: number | null;
  sort_order: number;
  attributes: { attribute: number; is_required: boolean }[];
  products_count: number;
};

export type SchemaItem = {
  id: number;
  code: string;
  name: string;
  type: AttrType;
  unit: string;
  is_filterable: boolean;
  is_required: boolean;
  options: string[];
  inherited_from: string | null;
};

export type AttrValue = string | number | boolean;

export type ProductRow = {
  id: number;
  sku: string;
  barcode: string;
  name: string;
  category: number;
  category_name: string;
  unit: string;
  unit_display: string;
  price: string;
  is_active: boolean;
  thumb_url: string | null;
  stock_total?: string | null;
  updated_at: string;
};

export type ProductImage = { id: number; url: string; thumb_url: string; is_main: boolean; sort_order: number };
export type ProductFile = { id: number; title: string; size: number; url: string; uploaded_by_name: string | null; created_at: string };

export type Product = Omit<ProductRow, "thumb_url"> & {
  slug: string;
  category_path: string;
  description: string;
  attributes: Record<string, AttrValue>;
  images: ProductImage[];
  files: ProductFile[];
  created_by_name: string | null;
  updated_by_name: string | null;
  created_at: string;
};

export type Facet = {
  code: string;
  name: string;
  type: AttrType;
  unit: string;
  min?: number;
  max?: number;
  values?: { value: string; count: number }[];
};

export type HistoryEntry = {
  date: string;
  user: string | null;
  type: "created" | "changed" | "deleted";
  changes: { field: string; label: string; old: string | null; new: string | null }[];
};

export const UNITS: { value: string; label: string }[] = [
  { value: "pcs", label: "шт" },
  { value: "kg", label: "кг" },
  { value: "g", label: "г" },
  { value: "l", label: "л" },
  { value: "m", label: "м" },
  { value: "m2", label: "м²" },
  { value: "pack", label: "уп" },
  { value: "set", label: "компл" },
];

// ---------- склад ----------

export type StockCell = { quantity: string; min_quantity: string; low: boolean; in_transit?: string };

export type StockRow = {
  id: number;
  sku: string;
  barcode?: string;
  unit?: string;
  name: string;
  unit_display: string;
  category_name: string;
  price: string;
  is_active: boolean;
  total: string;
  stocks: Record<string, StockCell>;
};

export type StockMatrix = Page<StockRow> & { locations: { id: number; code: string; name: string; kind: LocationKind }[] };

export type ProductStock = {
  location: number;
  location_name: string;
  kind: LocationKind;
  is_active: boolean;
  quantity: string;
  min_quantity: string;
  low: boolean;
  in_transit: string;
};

export type StockMoveRow = {
  id: number;
  moved_at: string;
  location_name: string;
  product: number;
  sku: string;
  name: string;
  quantity: string;
  doc_type: string;
  doc_title: string;
  doc_path: string | null;
  doc_id: number;
  doc_number: string;
};

export type DocStatus = "draft" | "posted";

export type DocLine = {
  id?: number;
  product: number;
  sku: string;
  barcode?: string;
  name: string;
  unit_display: string;
  price: string;
  quantity: string;
  stock?: string;
};

export type Doc = {
  id: number;
  number: string;
  date: string;
  status: DocStatus;
  status_display: string;
  location: number;
  location_name: string;
  comment: string;
  reason?: string;
  reason_display?: string;
  author_name: string | null;
  posted_at: string | null;
  posted_by_name: string | null;
  created_at: string;
  updated_at: string;
  lines: DocLine[];
};

export type DocListRow = {
  id: number;
  number: string;
  date: string;
  status: DocStatus;
  location_name: string;
  lines_count: number;
  total_quantity: string;
  author_name: string | null;
  comment: string;
  reason_display?: string;
};

export type Shortage = { product_id: string; sku: string; name: string; unit: string; location: string; available: string; required: string };

export type TransferStatus = "draft" | "shipped" | "received";

export type TransferLine = DocLine & {
  stock_destination: string;
  quantity_received: string | null;
  discrepancy: string | null;
};

export type TransferDoc = Omit<Doc, "status" | "location" | "location_name" | "lines"> & {
  status: TransferStatus;
  source: number;
  source_name: string;
  destination: number;
  destination_name: string;
  shipped_at: string | null;
  shipped_by_name: string | null;
  received_at: string | null;
  received_by_name: string | null;
  lines: TransferLine[];
};

export type TransferListRow = {
  id: number;
  number: string;
  date: string;
  status: TransferStatus;
  source_name: string;
  destination_name: string;
  lines_count: number;
  total_quantity: string;
  total_received: string | null;
  author_name: string | null;
  comment: string;
  shipped_at: string | null;
  received_at: string | null;
};

export type InventoryMode = "partial" | "full";

export type InventoryLine = {
  product: number;
  sku: string;
  barcode: string;
  name: string;
  unit_display: string;
  price: string;
  quantity_book: string;
  quantity_book_now: string | null;
  quantity_counted: string | null;
  quantity_book_posted: string | null;
  difference: string | null;
  auto_added: boolean;
  counted_at: string | null;
};

export type InventoryDoc = Omit<Doc, "lines" | "reason" | "reason_display"> & {
  mode: InventoryMode;
  mode_display: string;
  lines: InventoryLine[];
  summary: { lines: number; counted: number; surplus: string; shortage: string; surplus_sum: string; shortage_sum: string };
};

export type InventoryListRow = {
  id: number;
  number: string;
  date: string;
  status: DocStatus;
  location_name: string;
  mode: InventoryMode;
  mode_display: string;
  lines_count: number;
  counted_count: number;
  surplus: string;
  shortage: string;
  author_name: string | null;
  comment: string;
};

export type BookChange = { product_id: string; sku: string; name: string; was: string; now: string };

// ---------- продажи ----------

export type PaymentMethod = "cash" | "card" | "transfer" | "other";

export const PAYMENT_LABEL: Record<PaymentMethod, string> = {
  cash: "Наличные",
  card: "Карта",
  transfer: "Перевод",
  other: "Другое",
};

export type SaleLine = {
  product: number;
  sku: string;
  barcode: string;
  name: string;
  unit_display: string;
  quantity: string;
  price: string;
  discount: string;
  order_discount: string;
  amount: string;
  returned: string;
};

export type SaleReturnBrief = { id: number; number: string; date: string; status: DocStatus; total: string; reason_display: string; author_name: string | null };

export type Sale = {
  id: number;
  number: string;
  date: string;
  status: DocStatus;
  location: number;
  location_name: string;
  payment_method: PaymentMethod;
  payment_method_display: string;
  subtotal: string;
  order_discount: string;
  discount_total: string;
  discount_reason: string;
  total: string;
  comment: string;
  author_name: string | null;
  posted_at: string | null;
  payments: { method: PaymentMethod; method_display: string; amount: string }[];
  lines: SaleLine[];
  returns: SaleReturnBrief[];
};

export type SaleRow = Omit<Sale, "lines" | "returns"> & { lines_count: number; returned_total: string };

export type SalesPage = Page<SaleRow> & {
  summary: { count: number; total: string; discount: string; returns: string; with_discount: number; by_payment: Partial<Record<PaymentMethod, string>> };
};

export type SaleReturn = {
  id: number;
  number: string;
  date: string;
  status: DocStatus;
  sale: number;
  sale_number: string;
  location_name: string;
  reason: string;
  reason_display: string;
  payment_method_display: string;
  total: string;
  comment: string;
  author_name: string | null;
  lines: { product: number; sku: string; name: string; unit_display: string; quantity: string; amount: string }[];
};

export const DISCOUNT_REASONS = ["Постоянный клиент", "Акция", "Уценка, дефект", "Сотрудник", "Округление суммы"];

export const RETURN_REASONS = [
  { value: "changed_mind", label: "Не подошёл, передумал" },
  { value: "defect", label: "Брак" },
  { value: "mistake", label: "Ошибка продажи" },
  { value: "other", label: "Другое" },
];
