import { describe, expect, it } from "vitest";
import { canBecome, feed, toHiragana } from "./romaji";

describe("canBecome", () => {
  it.each([
    ["", "ぼーど"],
    ["b", "ぼーど"],
    ["s", "しょん"],
    ["sh", "しょん"],
    ["p", "っぷぼーど"],
    ["n", "んと"],
    ["n", "ねっと"],
    ["x", "っぷ"],
  ])("%s は %s になりうる", (pending, kana) => {
    expect(canBecome(pending, kana)).toBe(true);
  });
  it.each([
    ["k", "ぼーど"],
    ["by", "ぼーど"],
    ["k", "っぷ"],
    ["b", ""],
    ["b", "ーど"],
  ])("%s は %s にならない", (pending, kana) => {
    expect(canBecome(pending, kana)).toBe(false);
  });
});

describe("toHiragana", () => {
  it.each([
    ["watashiha", "わたしは"],
    ["kyouhaiitenkidesune.", "きょうはいいてんきですね。"],
    ["gakkou", "がっこう"],
    ["konnnichiha", "こんにちは"],
    ["kanni", "かんい"],
    ["hon'ya", "ほんや"],
    ["shinbun", "しんぶん"],
    ["tsukue", "つくえ"],
    ["chotto", "ちょっと"],
    ["fairu", "ふぁいる"],
    ["ra-men", "らーめん"],
    ["vaiorin", "ゔぁいおりん"],
    ["xtu", "っ"],
    ["nyanko", "にゃんこ"],
    ["2kai", "2かい"],
    ["3.14 to 1,000", "3.14 と 1,000"],
    ["ha.", "は。"],
    ["3ko,", "3こ、"],
    ["WATASHI", "わたし"],
  ])("%s → %s", (input, expected) => {
    expect(toHiragana(input)).toBe(expected);
  });
});

describe("feed", () => {
  it("keeps partial spelling pending", () => {
    expect(feed("", "k")).toEqual({ kana: "", pending: "k" });
    expect(feed("ky", "o")).toEqual({ kana: "きょ", pending: "" });
    expect(feed("n", "k")).toEqual({ kana: "ん", pending: "k" });
  });
});
