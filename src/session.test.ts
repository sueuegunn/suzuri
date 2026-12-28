import { describe, expect, it } from "vitest";
import {
  applyTopic,
  besideLineBreak,
  pinForKey,
  selectedRange,
  engineOrder,
  carrySelections,
  choose,
  chosenByUser,
  wasFirst,
  clampPin,
  emptySession,
  historyEntries,
  mergeRange,
  punctuationFences,
  rangeAround,
  retypeRange,
  shiftBoundaries,
  shiftRomaji,
  shiftSegments,
  splice,
  suggestionPlace,
  typeRomaji,
  type Segment,
} from "./session";

describe("suggestionPlace", () => {
  const seg = (start: number, reading: string, surface = reading): Segment => ({
    start,
    end: start + Array.from(reading).length,
    reading,
    candidates: [surface],
    selected: 0,
  });
  it("文節の先頭から始まる語", () => {
    const segs = [seg(0, "あにめ", "アニメ"), seg(3, "ー")];
    expect(suggestionPlace(segs, 4, "アニメーション")).toEqual({ from: 0, head: "", rest: "ション", inside: false });
    expect(suggestionPlace(segs, 4, "動画")).toEqual({ from: 0, head: "", rest: null, inside: false });
  });
  it("英数字の並びの途中から始まる語", () => {
    const segs = [seg(0, "これは"), seg(3, "suzuri, ya")];
    expect(suggestionPlace(segs, 2, "yalgi")).toEqual({ from: 1, head: "suzuri, ", rest: "lgi", inside: true });
    expect(suggestionPlace(segs, 2, "Yalgi")).toEqual({ from: 1, head: "suzuri, ", rest: null, inside: true });
  });
  it("表記が読みと1文字ずつ対応しない文節の途中からは出さない", () => {
    expect(suggestionPlace([seg(0, "きょうya", "今日ya")], 2, "yalgi")).toBeNull();
  });
});

describe("shiftBoundaries", () => {
  it("adds text typed at a boundary to the left segment", () => {
    expect(shiftBoundaries([4, 7], 4, 0, 2, 12)).toEqual([6, 9]);
  });
  it("collapses a segment emptied by deletion", () => {
    // 文節 [4,5) の1文字を消す
    expect(shiftBoundaries([4, 5, 8], 4, 1, 0, 9)).toEqual([4, 7]);
  });
  it("drops boundaries at the ends", () => {
    expect(shiftBoundaries([1], 0, 1, 0, 3)).toEqual([]);
  });
});

describe("shiftSegments", () => {
  const seg = (start: number, end: number, reading: string, surface: string, selected = 0) => ({
    start,
    end,
    reading,
    candidates: [surface, reading],
    selected,
  });
  // 「あとの|ぶんしょうは|どういう」
  const segments = [seg(0, 3, "あとの", "後の"), seg(3, 9, "ぶんしょうは", "文章は"), seg(9, 13, "どういう", "どういう")];
  it("keeps later segments aligned while deleting before them", () => {
    // 「あとの」の「の」を消す
    expect(shiftSegments(segments, "あとぶんしょうはどういう", 2, 1, 0).map((s) => [s.start, s.end, s.reading])).toEqual([
      [0, 2, "あと"],
      [2, 8, "ぶんしょうは"],
      [8, 12, "どういう"],
    ]);
    // 続けて「あと」も消すと、その文節はなくなる
    const once = shiftSegments(segments, "あとぶんしょうはどういう", 2, 1, 0);
    expect(shiftSegments(once, "ぶんしょうはどういう", 0, 2, 0).map((s) => [s.start, s.end, s.reading])).toEqual([
      [0, 6, "ぶんしょうは"],
      [6, 10, "どういう"],
    ]);
  });
  it("adds text typed at a boundary to the left segment", () => {
    expect(shiftSegments(segments, "あとのがぶんしょうはどういう", 3, 0, 1).map((s) => [s.start, s.end])).toEqual([
      [0, 4],
      [4, 10],
      [10, 14],
    ]);
  });
  it("keeps candidates and selection", () => {
    const chosen = [seg(0, 3, "あとの", "後の"), seg(3, 9, "ぶんしょうは", "文章は", 1)];
    expect(shiftSegments(chosen, "あとぶんしょうは", 2, 1, 0)[1]).toMatchObject({ selected: 1, reading: "ぶんしょうは" });
  });
});

describe("rangeAround", () => {
  it("covers the edited segment", () => {
    expect(rangeAround([4, 9], 5, 6, 12)).toEqual([4, 9]);
  });
  it("covers both sides when deleting at a boundary", () => {
    expect(rangeAround([4, 9], 4, 4, 12)).toEqual([0, 9]);
  });
});

describe("retypeRange", () => {
  it("also covers the previous segment", () => {
    // 「くるま|で」の末尾に打ったときは「くるまで…」をまとめて区切り直す
    expect(retypeRange([3], [], 4, 5, 5)).toEqual([0, 5]);
    expect(retypeRange([20, 30], [], 31, 32, 32)).toEqual([20, 32]);
  });
  it("covers segments starting within the window", () => {
    // 「アニメ|ー|しょ」の末尾に「ん」を打ったときは、先頭からまとめて区切り直す
    expect(retypeRange([3, 4], [], 6, 7, 7)).toEqual([0, 7]);
    expect(retypeRange([5, 22, 25, 27], [], 30, 31, 31)).toEqual([22, 31]);
  });
  it("does not cross a pinned boundary or a chosen segment", () => {
    expect(retypeRange([4, 9], [9], 10, 11, 11)).toEqual([9, 11]);
    expect(retypeRange([3, 4], [], 6, 7, 7, [3, 4])).toEqual([4, 7]);
  });
  it("does not cross a boundary right after punctuation", () => {
    // 「きょうは|はれ。|あした」の「あした」の末尾に打っても、前の文は区切り直さない
    expect(retypeRange([4, 7], [], 10, 11, 11, [], [7])).toEqual([7, 11]);
    // 2文目の先頭で消しても、前の文に戻らない
    expect(retypeRange([4, 7], [], 7, 7, 10, [], [7])).toEqual([7, 10]);
  });
  it("keeps the right segment when deleting up to a boundary that was already there", () => {
    // 前の文の末尾を Backspace で消したとき、右の文節（後ろの文の先頭）は区切り直さない
    expect(retypeRange([4, 9], [], 4, 4, 12, [], [], true)).toEqual([0, 4]);
    // 文節の途中で消したときは、その文節（と1つ前の文節）を区切り直す
    expect(retypeRange([4, 9], [], 6, 6, 12, [], [], true)).toEqual([0, 9]);
    // 元からの切れ目でなければ、今までどおり両側を区切り直す
    expect(retypeRange([4, 9], [], 4, 4, 12)).toEqual([0, 9]);
  });
});

describe("punctuationFences", () => {
  it("finds boundaries right after punctuation", () => {
    expect(punctuationFences("はれ。あめ、くもり", [2, 3, 5, 6])).toEqual([3, 6]);
  });
});

describe("carrySelections", () => {
  const seg = (start: number, end: number, reading: string, candidates: string[], selected = 0) => ({
    start,
    end,
    reading,
    candidates,
    selected,
  });
  it("keeps the chosen surface when range and reading are unchanged", () => {
    const prev = [seg(0, 2, "はし", ["橋", "箸"], 1), seg(2, 3, "を", ["を"])];
    const next = [
      { start: 0, end: 2, reading: "はし", candidates: ["橋", "端", "箸"] },
      { start: 2, end: 4, reading: "をわ", candidates: ["をわ"] },
    ];
    expect(carrySelections(prev, next).map((s) => s.selected)).toEqual([2, 0]);
  });
  it("第1候補のままだった文節は、新しい順の第1候補にする", () => {
    // 前の文節が変わって学習の順が入れ替わっても、前の第1候補を2番目として選んだままにしない
    const prev = [seg(0, 3, "でもの", ["出物", "デモの"])];
    const next = [{ start: 0, end: 3, reading: "でもの", candidates: ["デモの", "出物"] }];
    expect(carrySelections(prev, next).map((s) => s.selected)).toEqual([0]);
  });
});

describe("clampPin", () => {
  it("stays between neighbouring pins", () => {
    expect(clampPin([3, 6, 9], 1, 1, 12)).toBe(4);
    expect(clampPin([3, 6, 9], 1, 20, 12)).toBe(8);
    expect(clampPin([3, 4], 0, 9, 12)).toBe(3);
  });
});

it("splices by character", () => {
  expect(splice("わたし", 1, 1, "ゔぁ")).toBe("わゔぁし");
});

describe("mergeRange", () => {
  // わたしは|はしを|わたる（0..4, 4..7, 7..10）
  const bs = [4, 7];

  it("文節の途中から途中までを1文節にし、両側の残りを外隣とあわせて区切り直す", () => {
    // 「しははし」（2..6）を選ぶ。左の「わた」は先頭まで、右の「を」は「わたる」とあわせて区切り直す
    expect(mergeRange(bs, [], 2, 6, 10)).toEqual({ boundaries: [2, 6, 7], pinned: [2, 6], ranges: [[0, 2], [6, 10]] });
  });

  it("逆向きに選んでも同じ", () => {
    expect(mergeRange(bs, [], 6, 2, 10)).toEqual(mergeRange(bs, [], 2, 6, 10));
  });

  it("両端が区切りちょうどなら、ほかの文節は区切り直さない", () => {
    expect(mergeRange(bs, [], 0, 7, 10)).toEqual({ boundaries: [7], pinned: [7], ranges: [] });
  });

  it("手で決めた区切りは越えずに区切り直す", () => {
    expect(mergeRange(bs, [4], 5, 6, 10)?.ranges).toEqual([[4, 5], [6, 10]]);
    expect(mergeRange(bs, [7], 5, 6, 10)?.ranges).toEqual([[0, 5], [6, 7]]);
  });

  it("内側の手で決めた区切りは外す", () => {
    expect(mergeRange(bs, [4], 2, 8, 10)?.pinned).toEqual([2, 8]);
  });

  it("空の範囲なら null", () => {
    expect(mergeRange(bs, [], 3, 3, 10)).toBeNull();
  });
});

describe("typeRomaji", () => {
  const at = (kana: string, romaji: number[], pending = "") => ({
    ...emptySession,
    kana,
    caret: Array.from(kana).length,
    pending,
    romaji,
  });
  it("joins a letter left by kana mode with the next letter", () => {
    // 「k」が英字のまま残ったあとで a を打つ
    expect(typeRomaji(at("あk", [1]), "a")).toEqual({ pos: 1, removed: 1, kana: "か", pending: "" });
    expect(typeRomaji(at("あk", [1]), "y")).toEqual({ pos: 1, removed: 1, kana: "", pending: "ky" });
    expect(typeRomaji(at("k", [0]), "k")).toEqual({ pos: 0, removed: 1, kana: "っ", pending: "k" });
  });
  it("joins several letters left by kana mode", () => {
    expect(typeRomaji(at("ky", [0, 1]), "o")).toEqual({ pos: 0, removed: 2, kana: "きょ", pending: "" });
  });
  it("keeps letters that do not join", () => {
    expect(typeRomaji(at("k", [0]), "x")).toEqual({ pos: 1, removed: 0, kana: "", pending: "x" });
  });
  it("never joins letters typed in alphanumeric mode", () => {
    expect(typeRomaji(at("k", []), "a")).toEqual({ pos: 1, removed: 0, kana: "あ", pending: "" });
    // 英数モードの「k」のあとに、かなモードの「y」が残っている
    expect(typeRomaji(at("ky", [1]), "a")).toEqual({ pos: 1, removed: 1, kana: "や", pending: "" });
  });
});

describe("shiftRomaji", () => {
  it("drops removed letters and shifts later ones", () => {
    expect(shiftRomaji([0, 2, 5], 2, 1, 3)).toEqual([0, 7]);
  });
});

describe("historyEntries", () => {
  const seg = (start: number, end: number, reading: string, candidates: string[], selected = 0) => ({
    start,
    end,
    reading,
    candidates,
    selected,
  });
  const entry = (kana: string, extra: Partial<typeof emptySession> = {}) => ({ ...emptySession, kana, ...extra });

  it("puts the previous state first and drops saved entries with the same reading", () => {
    const prev = entry("いぬ", { caret: 1 });
    const list = historyEntries(prev, [entry("いぬ"), entry("ねこ")]);
    expect(list.map((s) => s.kana)).toEqual(["いぬ", "ねこ"]);
    // 入力カーソルは末尾に置く
    expect(list[0].caret).toBe(2);
  });

  it("keeps segments, selections and pins that cover the reading", () => {
    const segments = [seg(0, 2, "いぬ", ["犬", "イヌ"], 1)];
    const [s] = historyEntries(emptySession, [entry("いぬ", { segments, pinned: [2] })]);
    expect(s.segments).toEqual(segments);
    expect(s.pinned).toEqual([2]);
  });

  it("drops broken entries and segments that do not reach the end", () => {
    const list = historyEntries(emptySession, [
      null,
      { kana: 1 },
      entry(""),
      entry("いぬ", { segments: [seg(0, 1, "い", ["胃"])] }),
      entry("ねこ", { segments: [seg(0, 2, "ねこ", ["猫"], 3)] }),
    ]);
    expect(list.map((s) => [s.kana, s.segments])).toEqual([
      ["いぬ", null],
      ["ねこ", null],
    ]);
  });
});

describe("キーでの区切りの操作", () => {
  it("入力カーソルのある文節の右端のピンを選び、最後の文節では左端のピンを選ぶ", () => {
    const pin = (caret: number) => pinForKey("わたしはきょうがっこう", [4, 7], caret);
    expect([0, 2, 4].map(pin)).toEqual([0, 0, 0]);
    expect([5, 7].map(pin)).toEqual([1, 1]);
    expect([8, 11].map(pin)).toEqual([1, 1]);
    expect(pinForKey("わたしは", [], 2)).toBeNull();
  });
  it("改行の前後の区切りは選ばない", () => {
    // あい｜うえ｜⏎｜かき｜くけ
    const pin = (caret: number) => pinForKey("あいうえ\nかきくけ", [2, 4, 5, 7], caret);
    expect([3, 4].map(pin)).toEqual([0, 0]);
    expect([5, 6, 7, 9].map(pin)).toEqual([3, 3, 3, 3]);
    expect(pinForKey("あ\nい", [1, 2], 3)).toBeNull();
    expect([3, 4, 5, 6].map((g) => besideLineBreak("あいうえ\nかきくけ", g))).toEqual([false, true, true, false]);
  });
  it("選んだあとで読みか入力カーソルが変わったら、選択は終わる", () => {
    const s = { ...emptySession, kana: "わたしは", caret: 1 };
    const sel = { anchor: 3, caret: 1, kana: "わたしは" };
    expect(selectedRange(s, sel)).toEqual({ from: 1, to: 3 });
    expect(selectedRange({ ...s, caret: 2 }, sel)).toBeNull();
    expect(selectedRange({ ...s, kana: "わたしも" }, sel)).toBeNull();
    expect(selectedRange({ ...s, pending: "k" }, sel)).toBeNull();
    expect(selectedRange(s, { ...sel, anchor: 1 })).toBeNull();
  });
});

describe("話題による選び直し", () => {
  const seg = (start: number, reading: string, candidates: string[], selected = 0): Segment => ({
    start,
    end: start + reading.length,
    reading,
    candidates,
    selected,
  });
  const base = [seg(0, "えきたいは", ["液体は"]), seg(5, "さんせい", ["賛成", "酸性", "産生"])];
  it("選んだ候補を反映し、変えないなら第1候補に戻す", () => {
    const once = applyTopic(base, base, [null, "酸性"]);
    expect(once.changed).toEqual([1]);
    expect(once.segments[1]).toMatchObject({ selected: 0, by: "topic", candidates: ["酸性", "賛成", "産生"] });
    // 同じ候補をもう一度選んでも変わらず、別の候補に移すときは元の順から移す
    expect(applyTopic(once.segments, base, [null, "酸性"]).changed).toEqual([]);
    expect(applyTopic(once.segments, base, [null, "産生"]).segments[1].candidates).toEqual(["産生", "賛成", "酸性"]);
    const back = applyTopic(once.segments, base, [null, null]);
    expect(back.changed).toEqual([1]);
    expect(back.segments[1]).toEqual(base[1]);
  });
  it("ユーザーが選んだ文節は、第1候補に戻したものも変えない", () => {
    const user = [base[0], choose(base[1], base[1].candidates, 0)];
    expect(applyTopic(user, base, [null, "酸性"]).changed).toEqual([]);
    const other = [base[0], seg(5, "さんせい", ["賛成", "酸性", "産生"], 2)];
    expect(applyTopic(other, base, [null, "酸性"]).changed).toEqual([]);
  });
  it("問い合わせている間に範囲や読みが変わった文節は変えない", () => {
    expect(applyTopic([base[0], seg(5, "さんせいだ", ["賛成だ", "酸性だ"])], base, [null, "酸性"]).changed).toEqual([]);
  });
  it("変換し直しても、選んだ人と候補を引き継ぐ", () => {
    const plain = base.map(({ selected: _, ...s }) => s);
    const topic = applyTopic(base, base, [null, "酸性"]).segments;
    expect(carrySelections(topic, plain)[1]).toEqual(topic[1]);
    // 話題で選んだあとにユーザーが選び直しても、一番上に移した順のまま引き継ぐ
    for (const selected of [0, 1, 2]) {
      const override = choose(topic[1], topic[1].candidates, selected);
      expect(carrySelections([topic[0], override], plain)[1]).toEqual(override);
    }
    // 新しい候補の第1候補になっていたら、選び直していない文節に戻す
    const learned = [plain[0], { ...plain[1], candidates: ["酸性", "賛成", "産生"] }];
    expect(carrySelections(topic, learned)[1]).toEqual({ ...learned[1], selected: 0 });
    const user = [base[0], choose(base[1], base[1].candidates, 0)];
    expect(chosenByUser(carrySelections(user, plain)[1])).toBe(true);
  });
  it("一番上に移した候補を、エンジンの順に戻せる", () => {
    for (const choice of ["酸性", "産生"]) {
      const topic = applyTopic(base, base, [null, choice]).segments[1];
      expect(engineOrder(topic)).toEqual(base[1].candidates);
      // F6〜F10 で最後に足した候補があっても同じ
      const added = choose(topic, [...topic.candidates, "サンセイ"], 3);
      expect(engineOrder(added)).toEqual([...base[1].candidates, "サンセイ"]);
    }
  });
  it("自動で選んだ候補は学習せず、直したら学習する", () => {
    const topic = applyTopic(base, base, [null, "酸性"]).segments[1];
    expect(wasFirst(topic)).toBe(true);
    expect(wasFirst(choose(topic, topic.candidates, 1))).toBe(false);
    expect(wasFirst(choose(topic, topic.candidates, 2))).toBe(false);
    expect(wasFirst(base[1])).toBe(true);
    expect(wasFirst(choose(base[1], base[1].candidates, 1))).toBe(false);
  });
});
