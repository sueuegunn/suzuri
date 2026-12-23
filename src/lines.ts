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

/** 今の入力が何行あるか（折り返しと改行を数える） */
export function countRows(segments: Span[], tops: (number | null)[]): number {
  let rows = 1;
  let prev: number | null = null;
  segments.forEach((seg, i) => {
    if (isLineBreak(seg)) {
      rows++;
      prev = null;
      return;
    }
    if (prev !== null && tops[i] !== prev) rows++;
    prev = tops[i];
  });
  return rows;
}

/** 今 `rows` 行のとき、次に話題で候補を選び直す行。2行分打ち終えるたび（3・5・7…行目に入ったとき）に行う */
export function nextTopicRow(rows: number): number {
  return rows % 2 === 0 ? rows + 1 : rows + 2;
}

/**
 * 行数が変わったときに、話題で選び直すか（run）と、その次に選び直す行（next）。
 * 消して2行分より多く戻ったら、打ち直したときにもう一度選び直す。行の境目を行き来しただけでは繰り返さない
 */
export function stepTopicRow(next: number, rows: number): { run: boolean; next: number } {
  if (rows >= next) return { run: true, next: nextTopicRow(rows) };
  return { run: false, next: rows <= next - 4 ? nextTopicRow(rows) : next };
}
