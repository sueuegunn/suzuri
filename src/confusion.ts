// 打ち直しの組（「ki → ku」）から、キー同士の取り違え（「i → u」）を求める。描画を含まない純粋な処理だけを置く。

import type { Correction } from "./typingStats";

/**
 * キー同士の取り違え。typed は打ってしまったキー（消したほう）、meant は打つつもりだったキー（打ち直したほう）。
 * extra は打ち直しでなくなった余分なキー、missing は打ち直しで足した抜けていたキー
 */
export type Confusions = {
  subs: { typed: string; meant: string; count: number }[];
  extra: Map<string, number>;
  missing: Map<string, number>;
};

type Op = { kind: "same" | "sub"; a: string; b: string } | { kind: "del"; a: string } | { kind: "ins"; b: string };

/**
 * 2つのキーの並びを、置き換え・削除・挿入の数が最小になるように並べる（レーベンシュタイン距離の経路）。
 * 同じ数なら置き換えを選ぶ（「ki → ku」は i と u の取り違えとみる）
 */
export function align(from: string, to: string): Op[] {
  const a = Array.from(from);
  const b = Array.from(to);
  const d = Array.from({ length: a.length + 1 }, (_, i) => Array.from({ length: b.length + 1 }, (_, j) => i + j));
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      d[i][j] = Math.min(d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1), d[i - 1][j] + 1, d[i][j - 1] + 1);
    }
  }
  const ops: Op[] = [];
  let [i, j] = [a.length, b.length];
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && d[i][j] === d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)) {
      ops.push({ kind: a[i - 1] === b[j - 1] ? "same" : "sub", a: a[i - 1], b: b[j - 1] });
      i--;
      j--;
    } else if (i > 0 && d[i][j] === d[i - 1][j] + 1) {
      ops.push({ kind: "del", a: a[i - 1] });
      i--;
    } else {
      ops.push({ kind: "ins", b: b[j - 1] });
      j--;
    }
  }
  return ops.reverse();
}

const add = (m: Map<string, number>, k: string, n: number) => m.set(k, (m.get(k) ?? 0) + n);

/** 打ち直しの組を、キー同士の取り違えにまとめる。大文字と小文字は同じキーとみる */
export function confusions(corrections: Correction[]): Confusions {
  const subs = new Map<string, number>();
  const extra = new Map<string, number>();
  const missing = new Map<string, number>();
  for (const c of corrections) {
    for (const op of align(c.from.toLowerCase(), c.to.toLowerCase())) {
      if (op.kind === "sub") add(subs, `${op.a}\t${op.b}`, c.count);
      else if (op.kind === "del") add(extra, op.a, c.count);
      else if (op.kind === "ins") add(missing, op.b, c.count);
    }
  }
  return {
    subs: [...subs]
      .map(([k, count]) => {
        const [typed, meant] = k.split("\t");
        return { typed, meant, count };
      })
      .sort((x, y) => y.count - x.count),
    extra,
    missing,
  };
}

/** 向きをまとめた取り違えの組（「i ↔ u」）。多い順 */
export function confusedPairs(c: Confusions): { keys: [string, string]; count: number }[] {
  const pairs = new Map<string, number>();
  for (const s of c.subs) add(pairs, [s.typed, s.meant].sort().join("\t"), s.count);
  return [...pairs]
    .map(([k, count]) => ({ keys: k.split("\t") as [string, string], count }))
    .sort((x, y) => y.count - x.count);
}

/** キーごとの、取り違えに関わった回数（打ってしまった側と、打つつもりだった側の両方を数える） */
export function involvement(c: Confusions): Map<string, number> {
  const m = new Map<string, number>();
  for (const s of c.subs) {
    add(m, s.typed, s.count);
    add(m, s.meant, s.count);
  }
  return m;
}

const CODE_OF_SYMBOL: Record<string, string> = {
  "-": "Minus",
  "=": "Equal",
  "[": "BracketLeft",
  "]": "BracketRight",
  "\\": "Backslash",
  ";": "Semicolon",
  "'": "Quote",
  ",": "Comma",
  ".": "Period",
  "/": "Slash",
  "`": "Backquote",
};

/** 打った文字の、US 配列でのキーの位置（KeyboardEvent.code）。分からなければ null */
export function codeOfChar(ch: string): string | null {
  if (/^[a-z]$/i.test(ch)) return `Key${ch.toUpperCase()}`;
  if (/^[0-9]$/.test(ch)) return `Digit${ch}`;
  return CODE_OF_SYMBOL[ch] ?? null;
}

/** キーの位置（KeyboardEvent.code）で打つ、US 配列での文字（小文字）。文字を打たないキーなら null */
export function charOfCode(code: string): string | null {
  const m = /^(?:Key([A-Z])|Digit([0-9]))$/.exec(code);
  if (m) return (m[1] ?? m[2]).toLowerCase();
  return Object.entries(CODE_OF_SYMBOL).find(([, c]) => c === code)?.[0] ?? null;
}
