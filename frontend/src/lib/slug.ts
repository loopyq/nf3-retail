// Транслитерация для слагов — та же таблица, что на сервере (apps/catalog/codes.py).
const TR: Record<string, string> = {
  а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "e", ж: "zh", з: "z", и: "i", й: "y", к: "k", л: "l", м: "m",
  н: "n", о: "o", п: "p", р: "r", с: "s", т: "t", у: "u", ф: "f", х: "h", ц: "ts", ч: "ch", ш: "sh", щ: "sch",
  ъ: "", ы: "y", ь: "", э: "e", ю: "yu", я: "ya", і: "i", ї: "yi", є: "ye", ґ: "g",
};

export function slugify(text: string, maxLen = 80) {
  const s = [...(text || "").toLowerCase()].map((ch) => TR[ch] ?? ch).join("");
  return s.replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, maxLen).replace(/-+$/, "") || "item";
}

export const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
