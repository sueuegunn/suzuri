import { describe, expect, it } from "vitest";
import { align, charOfCode, codeOfChar, confusedPairs, confusions, involvement } from "./confusion";
import type { Correction } from "./typingStats";

const c = (from: string, to: string, count = 1): Correction => ({ from, to, mode: "kana", count });

describe("align", () => {
  it("prefers substitutions and finds extra or missing keys", () => {
    expect(align("ki", "ku").filter((o) => o.kind !== "same")).toEqual([{ kind: "sub", a: "i", b: "u" }]);
    expect(align("si", "shi").filter((o) => o.kind !== "same")).toEqual([{ kind: "ins", b: "h" }]);
    expect(align("nna", "na").filter((o) => o.kind !== "same")).toEqual([{ kind: "del", a: "n" }]);
  });
});

describe("confusions", () => {
  it("sums key substitutions by direction and merges them into pairs", () => {
    const r = confusions([c("ki", "ku", 3), c("u", "i", 2), c("ro", "to"), c("si", "shi", 4)]);
    expect(r.subs).toEqual([
      { typed: "i", meant: "u", count: 3 },
      { typed: "u", meant: "i", count: 2 },
      { typed: "r", meant: "t", count: 1 },
    ]);
    expect(r.missing.get("h")).toBe(4);
    expect(confusedPairs(r)).toEqual([
      { keys: ["i", "u"], count: 5 },
      { keys: ["r", "t"], count: 1 },
    ]);
    expect(involvement(r).get("i")).toBe(5);
  });

  it("treats upper and lower case as the same key", () => {
    expect(confusions([c("K", "k"), c("A", "s")]).subs).toEqual([{ typed: "a", meant: "s", count: 1 }]);
  });
});

describe("codeOfChar", () => {
  it("maps typed characters to key positions", () => {
    expect(codeOfChar("i")).toBe("KeyI");
    expect(codeOfChar("7")).toBe("Digit7");
    expect(codeOfChar("-")).toBe("Minus");
    expect(codeOfChar("あ")).toBeNull();
  });
});

describe("charOfCode", () => {
  it("is the inverse of codeOfChar", () => {
    for (const ch of ["a", "z", "0", "-", ";", "/"]) expect(charOfCode(codeOfChar(ch)!)).toBe(ch);
    expect(charOfCode("ShiftLeft")).toBeNull();
  });
});
