import { describe, expect, it } from "vitest";
import type { UserWord } from "./engine";
import { filterWords, sortWords } from "./userWordList";

const word = (reading: string, surface: string, created: number, updated: number): UserWord => ({
  reading,
  surface,
  pos: "noun",
  created,
  updated,
});

// 登録した順
const words = [
  word("たなか", "田中", 100, 400),
  word("すずり", "スズリ", 200, 200),
  word("npm", "npm", 300, 300),
];

const surfaces = (list: UserWord[]) => list.map((w) => w.surface);

describe("sortWords", () => {
  it("最終編集日時と作成日時は新しい順", () => {
    expect(surfaces(sortWords(words, "updated"))).toEqual(["田中", "npm", "スズリ"]);
    expect(surfaces(sortWords(words, "created"))).toEqual(["npm", "スズリ", "田中"]);
  });

  it("辞書順は読みの順", () => {
    expect(surfaces(sortWords(words, "reading"))).toEqual(["npm", "スズリ", "田中"]);
  });

  it("日時のない古い語は、あとから登録したものを上にする", () => {
    const old = [word("あ", "A", 0, 0), word("い", "B", 0, 0)];
    expect(surfaces(sortWords(old, "updated"))).toEqual(["B", "A"]);
    expect(surfaces(sortWords(old, "created"))).toEqual(["B", "A"]);
  });

  it("元の並びは変えない", () => {
    sortWords(words, "reading");
    expect(surfaces(words)).toEqual(["田中", "スズリ", "npm"]);
  });
});

describe("filterWords", () => {
  it("読みか表記に含む語を残す", () => {
    expect(surfaces(filterWords(words, "すず"))).toEqual(["スズリ"]);
    expect(surfaces(filterWords(words, "田"))).toEqual(["田中"]);
  });

  it("カタカナとひらがな、大文字と小文字、全角と半角を区別しない", () => {
    expect(surfaces(filterWords(words, "スズ"))).toEqual(["スズリ"]);
    expect(surfaces(filterWords(words, "NPM"))).toEqual(["npm"]);
    expect(surfaces(filterWords(words, "ｎｐ"))).toEqual(["npm"]);
  });

  it("空なら絞り込まない", () => {
    expect(filterWords(words, "  ")).toHaveLength(3);
    expect(filterWords(words, "ない")).toHaveLength(0);
  });
});
