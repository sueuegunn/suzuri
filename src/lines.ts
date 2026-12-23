// 画面の行（折り返し）の計算。測った位置を受け取るだけで、描画を含まない純粋な処理だけを置く。

import type { EngineSegment } from "./session";

type Span = Pick<EngineSegment, "start" | "end" | "reading">;

/** 改行の文節か */
export function isLineBreak(seg: Pick<EngineSegment, "reading">): boolean {
  return seg.reading === "\n";
}

/** 入力カーソルのある文節の番号。区切りの位置なら左の文節 */
export function caretSegment(segments: Span[], caret: number): number {
  const i = segments.findIndex((s) => s.start < caret && caret <= s.end);
  return i < 0 ? 0 : i;
}

/**
 * 入力カーソルのある行が折り返しで始まっているとき、その行の先頭の文字位置。1行目や改行の直後の行なら null。
 * `tops` は文節ごとの箱の上端（改行の文節は null）
 */
export function wrappedLineStart(segments: Span[], tops: (number | null)[], caret: number): number | null {
  if (segments.length === 0) return null;
  let i = caretSegment(segments, caret);
  if (tops[i] === null) return null;
  while (i > 0 && tops[i - 1] === tops[i]) i--;
  return i === 0 || tops[i - 1] === null ? null : segments[i].start;
}

/** 文字位置 `held` で行を改めたままにするとき、手前で行を改める文節の番号。改めなくてよければ null */
export function heldSegment(segments: Span[], held: number | null): number | null {
  if (held === null) return null;
  const i = segments.findIndex((s) => s.start <= held && held < s.end);
  return i <= 0 || isLineBreak(segments[i]) || isLineBreak(segments[i - 1]) ? null : i;
}
