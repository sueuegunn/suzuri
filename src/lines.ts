// 画面の行（折り返し）の計算と、話題で候補を選び直すきっかけの判断。描画を含まない純粋な処理だけを置く。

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

/** 話題で候補を選び直したときの、文の終わりの数と文節の数 */
export type TopicMark = { sentences: number; segments: number };

export const TOPIC_START: TopicMark = { sentences: 0, segments: 0 };

/** 文が終わらなくても、文節がこれだけ増えたら話題で候補を選び直す */
export const TOPIC_SEGMENTS = 8;

/**
 * 話題で候補を選び直すか（run）と、次の判断の基準（mark）。
 * 文の終わり（。？！と改行）が増えたときと、前の判断から文節が TOPIC_SEGMENTS 個増えたときに選び直す。
 * 消して減ったら基準も戻し、打ち直したときにもう一度選び直す。文節の数は打っている間に区切り直しで
 * 増減するので、大きく減ったときだけ戻す
 */
export function stepTopic(mark: TopicMark, kana: string, segments: number): { run: boolean; mark: TopicMark } {
  const sentences = Array.from(kana).filter((c) => "。？！\n".includes(c)).length;
  if (sentences > mark.sentences || segments >= mark.segments + TOPIC_SEGMENTS) {
    return { run: true, mark: { sentences, segments } };
  }
  const reset = segments <= mark.segments - TOPIC_SEGMENTS;
  return { run: false, mark: { sentences, segments: reset ? segments : mark.segments } };
}
