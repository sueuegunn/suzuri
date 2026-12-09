// 設定画面のユーザー辞書の一覧の並べ替えと絞り込み。描画を含まない純粋な処理だけを置く。

import type { UserWord } from "./engine";

/** 一覧の並び順。updated は最終編集日時の新しい順、created は作成日時の新しい順、reading は読みの辞書順 */
export type WordOrder = "updated" | "created" | "reading";

export const WORD_ORDERS: { key: WordOrder; title: string }[] = [
  { key: "updated", title: "最終編集日時" },
  { key: "created", title: "作成日時" },
  { key: "reading", title: "辞書順" },
];

/**
 * 並べ替える。words は登録した順（Rust から受け取ったまま）。日時が同じもの（日時を持たない古い形式で保存した語は
 * どれも 0）は、あとから登録したものを上にする
 */
export function sortWords(words: UserWord[], order: WordOrder): UserWord[] {
  const indexed = words.map((w, i) => ({ w, i }));
  const byTime = (key: "created" | "updated") => (a: (typeof indexed)[number], b: (typeof indexed)[number]) =>
    (b.w[key] ?? 0) - (a.w[key] ?? 0) || b.i - a.i;
  const byReading = (a: (typeof indexed)[number], b: (typeof indexed)[number]) =>
    a.w.reading.localeCompare(b.w.reading, "ja") || a.w.surface.localeCompare(b.w.surface, "ja") || a.i - b.i;
  indexed.sort(order === "reading" ? byReading : byTime(order));
  return indexed.map(({ w }) => w);
}

/** 比べるためにそろえる。英字は小文字に、カタカナはひらがなに、全角の英数字・記号は半角にする */
function fold(text: string): string {
  return Array.from(text.normalize("NFKC").toLowerCase())
    .map((c) => {
      const code = c.codePointAt(0)!;
      return code >= 0x30a1 && code <= 0x30f6 ? String.fromCodePoint(code - 0x60) : c;
    })
    .join("");
}

/** 読みか表記に query を含む語だけを残す。大文字・小文字、カタカナ・ひらがな、全角・半角は区別しない */
export function filterWords(words: UserWord[], query: string): UserWord[] {
  const q = fold(query.trim());
  if (q === "") return words;
  return words.filter((w) => fold(w.reading).includes(q) || fold(w.surface).includes(q));
}
