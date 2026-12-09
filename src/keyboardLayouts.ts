// 打鍵の記録のキーボードの絵（60% キーボード）の並び。位置と大きさはキー1個分を 1 とした単位で持つ。
// キーは物理的な位置（KeyboardEvent.code）で数えるので、配列（JIS・US）によらず同じ位置に出る。

export type KeyCap = {
  /** このキーで数える KeyboardEvent.code。60% キーボードで同じキーに載るもの（Esc と `）はまとめる */
  codes: string[];
  label: string;
  x: number;
  y: number;
  w?: number;
  h?: number;
  /** 傾き（度、時計回り）。(rx, ry) を中心に回す。登録したキーボードにだけある */
  r?: number;
  rx?: number;
  ry?: number;
};

/** 組み込みの並び */
export const BUILTIN_LAYOUTS: { key: string; title: string }[] = [
  { key: "rowStaggered", title: "一般的な並び" },
  { key: "columnStaggered", title: "カラムスタッガード" },
  { key: "ortholinear", title: "オーソリニア" },
];

const letter = (c: string) => ({ codes: [`Key${c}`], label: c });
const digit = (d: number) => ({ codes: [`Digit${d}`], label: String(d) });

/** 横に並べる。w を省いたキーは幅 1 */
function row(y: number, x: number, keys: (Omit<KeyCap, "x" | "y"> | number)[]): KeyCap[] {
  const out: KeyCap[] = [];
  for (const k of keys) {
    // 数だけのものは隙間
    if (typeof k === "number") {
      x += k;
      continue;
    }
    out.push({ ...k, x, y });
    x += k.w ?? 1;
  }
  return out;
}

function labels(mac: boolean) {
  return {
    esc: { codes: ["Escape", "Backquote"], label: "Esc" },
    tab: { codes: ["Tab"], label: "Tab" },
    caps: { codes: ["CapsLock"], label: "Caps" },
    bs: { codes: ["Backspace"], label: "BS" },
    enter: { codes: ["Enter", "NumpadEnter"], label: "Enter" },
    shiftL: { codes: ["ShiftLeft"], label: "Shift" },
    shiftR: { codes: ["ShiftRight"], label: "Shift" },
    ctrlL: { codes: ["ControlLeft"], label: mac ? "⌃" : "Ctrl" },
    ctrlR: { codes: ["ControlRight"], label: mac ? "⌃" : "Ctrl" },
    metaL: { codes: ["MetaLeft"], label: mac ? "⌘" : "Win" },
    metaR: { codes: ["MetaRight"], label: mac ? "⌘" : "Win" },
    altL: { codes: ["AltLeft"], label: mac ? "⌥" : "Alt" },
    altR: { codes: ["AltRight"], label: mac ? "⌥" : "Alt" },
    menu: { codes: ["ContextMenu"], label: "Menu" },
    space: { codes: ["Space"], label: "" },
    minus: { codes: ["Minus"], label: "-" },
    equal: { codes: ["Equal"], label: "=" },
    bl: { codes: ["BracketLeft"], label: "[" },
    br: { codes: ["BracketRight"], label: "]" },
    bslash: { codes: ["Backslash"], label: "\\" },
    semi: { codes: ["Semicolon"], label: ";" },
    quote: { codes: ["Quote"], label: "'" },
    comma: { codes: ["Comma"], label: "," },
    period: { codes: ["Period"], label: "." },
    slash: { codes: ["Slash"], label: "/" },
    eisu: { codes: ["Lang2", "NonConvert"], label: mac ? "英数" : "無変換" },
    kana: { codes: ["Lang1", "Convert", "KanaMode"], label: mac ? "かな" : "変換" },
    left: { codes: ["ArrowLeft"], label: "←" },
    down: { codes: ["ArrowDown"], label: "↓" },
    up: { codes: ["ArrowUp"], label: "↑" },
    right: { codes: ["ArrowRight"], label: "→" },
  };
}

const QWERTY = "QWERTYUIOP".split("");
const ASDF = "ASDFGHJKL".split("");
const ZXCV = "ZXCVBNM".split("");
const DIGITS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 0];

/** 一般的な、行ごとにずれた並び（US 配列の 60%） */
function rowStaggered(mac: boolean): KeyCap[] {
  const k = labels(mac);
  return [
    ...row(0, 0, [k.esc, ...DIGITS.map(digit), k.minus, k.equal, { ...k.bs, w: 2 }]),
    ...row(1, 0, [{ ...k.tab, w: 1.5 }, ...QWERTY.map(letter), k.bl, k.br, { ...k.bslash, w: 1.5 }]),
    ...row(2, 0, [{ ...k.caps, w: 1.75 }, ...ASDF.map(letter), k.semi, k.quote, { ...k.enter, w: 2.25 }]),
    ...row(3, 0, [{ ...k.shiftL, w: 2.25 }, ...ZXCV.map(letter), k.comma, k.period, k.slash, { ...k.shiftR, w: 2.75 }]),
    ...row(4, 0, [
      { ...k.ctrlL, w: 1.25 },
      { ...k.metaL, w: 1.25 },
      { ...k.altL, w: 1.25 },
      { ...k.space, w: 6.25 },
      { ...k.altR, w: 1.25 },
      { ...k.metaR, w: 1.25 },
      { ...k.menu, w: 1.25 },
      { ...k.ctrlR, w: 1.25 },
    ]),
  ];
}

/** 列ごとに縦にずれた、左右に分かれた並び（6列4段と親指のキー） */
function columnStaggered(mac: boolean): KeyCap[] {
  const k = labels(mac);
  // 小指から人差し指の内側までの縦のずれ。右手は左右を反転する
  const offsets = [0.5, 0.5, 0.25, 0, 0.25, 0.375];
  const left = [
    [k.esc, ...[1, 2, 3, 4, 5].map(digit)],
    [k.tab, ...QWERTY.slice(0, 5).map(letter)],
    [{ ...k.ctrlL, codes: ["ControlLeft", "CapsLock"] }, ...ASDF.slice(0, 5).map(letter)],
    [k.shiftL, ...ZXCV.slice(0, 5).map(letter)],
  ];
  const right = [
    [...[6, 7, 8, 9, 0].map(digit), { ...k.minus, codes: ["Minus", "Equal"] }],
    [...QWERTY.slice(5).map(letter), { ...k.bl, codes: ["BracketLeft", "BracketRight", "Backslash"] }],
    [...ASDF.slice(5).map(letter), k.semi, k.quote],
    [...ZXCV.slice(5).map(letter), k.comma, k.period, k.slash, k.shiftR],
  ];
  const keys: KeyCap[] = [];
  left.forEach((r, y) => r.forEach((key, c) => keys.push({ ...key, x: c, y: y + offsets[c] })));
  right.forEach((r, y) => r.forEach((key, c) => keys.push({ ...key, x: 8 + c, y: y + offsets[5 - c] })));
  return [
    ...keys,
    ...row(4.75, 2.5, [k.altL, k.metaL, { ...k.space, w: 1.5 }]),
    ...row(4.75, 8, [{ ...k.enter, w: 1.5 }, k.bs, k.altR]),
  ];
}

/** 碁盤の目の並び（12列5段） */
function ortholinear(mac: boolean): KeyCap[] {
  const k = labels(mac);
  return [
    ...row(0, 0, [k.esc, ...DIGITS.map(digit), k.bs]),
    ...row(1, 0, [k.tab, ...QWERTY.map(letter), { ...k.minus, codes: ["Minus", "Equal"] }]),
    ...row(2, 0, [{ ...k.ctrlL, codes: ["ControlLeft", "CapsLock"] }, ...ASDF.map(letter), k.semi, k.quote]),
    ...row(3, 0, [k.shiftL, ...ZXCV.map(letter), k.comma, k.period, k.slash, k.enter]),
    ...row(4, 0, [
      { ...k.bl, codes: ["BracketLeft", "BracketRight", "Backslash"], label: "[ ]" },
      k.metaL,
      k.altL,
      k.eisu,
      { ...k.space, w: 2 },
      k.kana,
      k.altR,
      k.left,
      k.down,
      k.up,
      k.right,
    ]),
  ];
}

/** 組み込みの並びのキー。知らない並びなら一般的な並び */
export function builtinKeyCaps(layout: string, mac: boolean): KeyCap[] {
  switch (layout) {
    case "columnStaggered":
      return columnStaggered(mac);
    case "ortholinear":
      return ortholinear(mac);
    default:
      return rowStaggered(mac);
  }
}

/** KeyboardEvent.code に載せる表示名（登録したキーボードの絵に使う） */
export function keyLabel(code: string, mac: boolean): string {
  for (const cap of Object.values(labels(mac))) {
    if (cap.codes.includes(code)) return cap.label;
  }
  return codeLabel(code);
}

/** キーの中心。傾いたキーは傾けた後の位置 */
export function capCenter(cap: KeyCap): { x: number; y: number } {
  const x = cap.x + (cap.w ?? 1) / 2;
  const y = cap.y + (cap.h ?? 1) / 2;
  if (!cap.r) return { x, y };
  return rotate(x, y, cap);
}

function rotate(x: number, y: number, cap: KeyCap) {
  const t = ((cap.r ?? 0) * Math.PI) / 180;
  const [cx, cy] = [cap.rx ?? 0, cap.ry ?? 0];
  const [dx, dy] = [x - cx, y - cy];
  return { x: cx + dx * Math.cos(t) - dy * Math.sin(t), y: cy + dx * Math.sin(t) + dy * Math.cos(t) };
}

/** 絵全体の範囲。傾いたキーは四隅で測る */
export function capsBounds(caps: KeyCap[]): { minX: number; minY: number; maxX: number; maxY: number } {
  const xs: number[] = [];
  const ys: number[] = [];
  for (const cap of caps) {
    const [w, h] = [cap.w ?? 1, cap.h ?? 1];
    for (const [x, y] of [
      [cap.x, cap.y],
      [cap.x + w, cap.y],
      [cap.x, cap.y + h],
      [cap.x + w, cap.y + h],
    ]) {
      const p = cap.r ? rotate(x, y, cap) : { x, y };
      xs.push(p.x);
      ys.push(p.y);
    }
  }
  if (xs.length === 0) return { minX: 0, minY: 0, maxX: 1, maxY: 1 };
  return { minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys) };
}

/** 絵にないキーの表示名。KeyboardEvent.code から作る */
export function codeLabel(code: string): string {
  const known: Record<string, string> = {
    ArrowLeft: "←",
    ArrowRight: "→",
    ArrowUp: "↑",
    ArrowDown: "↓",
    Delete: "Delete",
    Home: "Home",
    End: "End",
    Lang1: "かな",
    Lang2: "英数",
    Convert: "変換",
    NonConvert: "無変換",
    KanaMode: "カタカナひらがな",
    IntlYen: "¥",
    IntlRo: "ろ",
    Backquote: "`",
    Insert: "Ins",
    PageUp: "PgUp",
    PageDown: "PgDn",
    PrintScreen: "PrtSc",
    ScrollLock: "ScrLk",
    Pause: "Pause",
  };
  return known[code] ?? code.replace(/^(Key|Digit)/, "");
}
