import { describe, expect, it } from "vitest";
import { caretSegment, heldSegment, stepTopic, TOPIC_START, wrappedLineStart } from "./lines";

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

describe("話題で選び直すきっかけ", () => {
  /** 読みと文節の数を順に渡し、選び直した読みを返す */
  const runs = (...steps: [string, number][]) => {
    let mark = TOPIC_START;
    return steps
      .filter(([kana, segments]) => {
        const step = stepTopic(mark, kana, segments);
        mark = step.mark;
        return step.run;
      })
      .map(([kana]) => kana);
  };
  it("文が終わるたびに1度だけ選び直す", () => {
    expect(
      runs(["はれ", 1], ["はれ。", 2], ["はれ。あ", 3], ["はれ。あ、", 4], ["はれ。あ、い？", 6], ["はれ。あ、い？\n", 7]),
    ).toEqual(["はれ。", "はれ。あ、い？", "はれ。あ、い？\n"]);
  });
  it("文が終わらなくても、文節が8個増えたら選び直す", () => {
    expect(runs(["a", 7], ["b", 8], ["c", 7], ["d", 8], ["e", 15], ["f", 16])).toEqual(["b", "f"]);
    // 文の終わりで選び直したら、そこから数え直す
    expect(runs(["あ。", 5], ["あ。い", 12], ["あ。いう", 13])).toEqual(["あ。", "あ。いう"]);
  });
  it("消してから打ち直したら、もう一度選び直す", () => {
    expect(runs(["あ。", 2], ["あ", 1], ["あ。", 2])).toEqual(["あ。", "あ。"]);
    expect(runs(["a", 16], ["b", 8], ["c", 16])).toEqual(["a", "c"]);
  });
});
