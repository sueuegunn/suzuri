import { describe, expect, it } from "vitest";
import { caretSegment, countRows, heldSegment, stepTopicRow, wrappedLineStart } from "./lines";

/** 読みの並びから文節を作る */
const segs = (...readings: string[]) => {
  let start = 0;
  return readings.map((reading) => {
    const seg = { start, end: start + Array.from(reading).length, reading };
    start = seg.end;
    return seg;
  });
};

describe("行の保持", () => {
  const s = segs("きょうは", "はれ", "あしたは", "あめ");
  it("入力カーソルのある文節。区切りの上なら左", () => {
    expect(caretSegment(s, 0)).toBe(0);
    expect(caretSegment(s, 4)).toBe(0);
    expect(caretSegment(s, 5)).toBe(1);
  });
  it("折り返した行の先頭を返す", () => {
    expect(wrappedLineStart(s, [0, 0, 50, 50], 12)).toBe(6);
    expect(wrappedLineStart(s, [0, 0, 50, 50], 5)).toBeNull();
    expect(wrappedLineStart([], [], 0)).toBeNull();
  });
  it("改行で始まる行は折り返しではない", () => {
    const b = segs("はれ", "\n", "あめ", "ゆき");
    expect(wrappedLineStart(b, [0, null, 50, 50], 7)).toBeNull();
    expect(wrappedLineStart(b, [0, null, 50, 100], 7)).toBe(5);
    expect(wrappedLineStart(b, [0, null, 50, 100], 3)).toBeNull();
  });
  it("区切りが変わっても、その文字を含む文節の手前で行を改める", () => {
    expect(heldSegment(s, 6)).toBe(2);
    expect(heldSegment(segs("きょうは", "はれあしたは", "あめ"), 6)).toBe(1);
    // 1文節目・改行の前後・もうない文字では改めない
    expect(heldSegment(segs("きょうははれ"), 5)).toBeNull();
    expect(heldSegment(segs("はれ", "\n", "あめ"), 3)).toBeNull();
    expect(heldSegment(s, 12)).toBeNull();
    expect(heldSegment(s, null)).toBeNull();
  });
});

describe("話題で選び直す行", () => {
  it("折り返しと改行を数える", () => {
    expect(countRows([], [])).toBe(1);
    expect(countRows(segs("あ", "い", "う"), [0, 0, 50])).toBe(2);
    expect(countRows(segs("あ", "\n", "い", "う"), [0, null, 50, 100])).toBe(3);
    expect(countRows(segs("あ", "\n", "\n"), [0, null, null])).toBe(3);
  });
  it("3行目・5行目に入ったときに1度だけ選び直す", () => {
    let next = 3;
    const runs = [1, 2, 3, 3, 4, 3, 5, 4, 5, 8, 9].filter((rows) => {
      const step = stepTopicRow(next, rows);
      next = step.next;
      return step.run;
    });
    expect(runs).toEqual([3, 5, 8, 9]);
  });
  it("大きく消したら、打ち直したときにもう一度選び直す", () => {
    expect(stepTopicRow(5, 2)).toEqual({ run: false, next: 5 });
    expect(stepTopicRow(5, 1)).toEqual({ run: false, next: 3 });
  });
});
