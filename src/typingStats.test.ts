import { describe, expect, it } from "vitest";
import { CorrectionTracker, correctionLabel, type Left, type TypingMode } from "./typingStats";

type Step = [kind: "letter" | "backspace" | "other", text: string, pending: string, key?: string];

/** 打鍵の並びを、各打鍵のあとの左側（確定したかな・打ちかけのローマ字）で表して流す */
function run(steps: Step[], mode: TypingMode = "kana") {
  const t = new CorrectionTracker();
  let prev: Left = { text: "", pending: "" };
  for (const [kind, text, pending, key] of steps) {
    const next = { text, pending };
    t.observe(kind, prev, next, key ?? "", mode);
    prev = next;
  }
  return t.take().map((c) => `${c.mode}:${c.from}→${c.to}×${c.count}`);
}

describe("CorrectionTracker", () => {
  it("pairs a mistyped romaji key with the key typed in its place", () => {
    // ka で「か」、j を打って消し、z を打つ
    expect(
      run([
        ["letter", "", "k", "k"],
        ["letter", "か", "", "a"],
        ["letter", "か", "j", "j"],
        ["backspace", "か", ""],
        ["letter", "か", "z", "z"],
      ]),
    ).toEqual(["kana:j→z×1"]);
  });

  it("pairs the keys of deleted kana with the keys typed in its place", () => {
    expect(
      run([
        ["letter", "", "k", "k"],
        ["letter", "き", "", "i"],
        ["backspace", "", ""],
        ["letter", "", "k", "k"],
        ["letter", "く", "", "u"],
      ]),
    ).toEqual(["kana:ki→ku×1"]);
  });

  it("keeps the key shared with the remaining kana (っ of っか)", () => {
    expect(
      run([
        ["letter", "", "k", "k"],
        ["letter", "っ", "k", "k"],
        ["letter", "っか", "", "a"],
        ["backspace", "っ", ""],
        ["letter", "っ", "t", "t"],
        ["letter", "った", "", "a"],
      ]),
    ).toEqual(["kana:ka→ta×1"]);
  });

  it("records alphanumeric mode with the keys only", () => {
    expect(
      run(
        [
          ["letter", "t", "", "t"],
          ["letter", "te", "", "e"],
          ["backspace", "t", ""],
          ["letter", "tw", "", "w"],
        ],
        "alnum",
      ),
    ).toEqual(["alnum:e→w×1"]);
  });

  it("does not count rewrites longer than three characters or deletions after moving", () => {
    expect(
      run([
        ["letter", "あ", "", "a"],
        ["letter", "あい", "", "i"],
        ["letter", "あいう", "", "u"],
        ["letter", "あいうえ", "", "e"],
        ["backspace", "あいう", ""],
        ["backspace", "あい", ""],
        ["backspace", "あ", ""],
        ["backspace", "", ""],
        ["letter", "お", "", "o"],
      ]),
    ).toEqual([]);
    expect(
      run([
        ["letter", "あ", "", "a"],
        ["letter", "あい", "", "i"],
        ["other", "あい", ""],
        ["backspace", "あ", ""],
        ["letter", "あう", "", "u"],
      ]),
    ).toEqual([]);
  });

  it("drops a correction interrupted by another operation and ignores retyping the same keys", () => {
    expect(
      run([
        ["letter", "", "k", "k"],
        ["letter", "か", "", "a"],
        ["backspace", "", ""],
        ["letter", "", "k", "k"],
        ["other", "", "k"],
        ["letter", "き", "", "i"],
      ]),
    ).toEqual([]);
    expect(
      run([
        ["letter", "", "k", "k"],
        ["letter", "か", "", "a"],
        ["backspace", "", ""],
        ["letter", "", "k", "k"],
        ["letter", "か", "", "a"],
      ]),
    ).toEqual([]);
  });

  it("follows a correction that is itself corrected", () => {
    // か を消して k と打ちかけ、それも消して t から打ち直す
    expect(
      run([
        ["letter", "", "k", "k"],
        ["letter", "か", "", "a"],
        ["backspace", "", ""],
        ["letter", "", "k", "k"],
        ["backspace", "", ""],
        ["letter", "", "t", "t"],
        ["letter", "た", "", "a"],
      ]),
    ).toEqual(["kana:ka→ta×1"]);
  });
});

describe("correctionLabel", () => {
  it("adds kana in kana mode only", () => {
    expect(correctionLabel("ki", "kana")).toBe("ki (き)");
    expect(correctionLabel("j", "kana")).toBe("j");
    expect(correctionLabel("ki", "alnum")).toBe("ki");
  });
});
