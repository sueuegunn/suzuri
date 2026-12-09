// 登録したキーボード。QMK のキーボードの定義（info.json・keyboard.json）とキーマップ（keymap.json）から、
// 打鍵の記録のキーボードの絵を作る。キーは KeyboardEvent.code で数えるので、キーマップの一番下の層の
// キーコードを code に直し、そのキーの位置に置く。

import { keyLabel, type KeyCap } from "./keyboardLayouts";

export type CustomKeyboard = {
  /** "custom:" で始まる */
  id: string;
  name: string;
  caps: KeyCap[];
};

/** 設定ファイルから読んだものを確かめる。形が違えば null */
export function customKeyboardFrom(value: unknown): CustomKeyboard | null {
  if (typeof value !== "object" || value === null) return null;
  const v = value as Record<string, unknown>;
  if (typeof v.id !== "string" || !v.id.startsWith("custom:") || typeof v.name !== "string") return null;
  if (!Array.isArray(v.caps)) return null;
  const caps: KeyCap[] = [];
  for (const c of v.caps) {
    if (typeof c !== "object" || c === null) return null;
    const k = c as Record<string, unknown>;
    if (!Array.isArray(k.codes) || !k.codes.every((x) => typeof x === "string")) return null;
    if (typeof k.label !== "string" || typeof k.x !== "number" || typeof k.y !== "number") return null;
    const cap: KeyCap = { codes: k.codes as string[], label: k.label, x: k.x, y: k.y };
    for (const key of ["w", "h", "r", "rx", "ry"] as const) {
      if (typeof k[key] === "number") cap[key] = k[key] as number;
    }
    caps.push(cap);
  }
  return { id: v.id, name: v.name, caps };
}

/** QMK の基本のキーコード → KeyboardEvent.code。短い名前と長い名前の両方を持つ */
const BASIC: Record<string, string> = (() => {
  const m: Record<string, string> = {};
  for (const c of "ABCDEFGHIJKLMNOPQRSTUVWXYZ") m[`KC_${c}`] = `Key${c}`;
  for (let d = 0; d <= 9; d++) m[`KC_${d}`] = `Digit${d}`;
  for (let f = 1; f <= 24; f++) m[`KC_F${f}`] = `F${f}`;
  const names: [string[], string][] = [
    [["KC_ENT", "KC_ENTER"], "Enter"],
    [["KC_ESC", "KC_ESCAPE"], "Escape"],
    [["KC_BSPC", "KC_BACKSPACE"], "Backspace"],
    [["KC_TAB"], "Tab"],
    [["KC_SPC", "KC_SPACE"], "Space"],
    [["KC_MINS", "KC_MINUS"], "Minus"],
    [["KC_EQL", "KC_EQUAL"], "Equal"],
    [["KC_LBRC", "KC_LEFT_BRACKET"], "BracketLeft"],
    [["KC_RBRC", "KC_RIGHT_BRACKET"], "BracketRight"],
    [["KC_BSLS", "KC_BACKSLASH", "KC_NUHS", "KC_NONUS_HASH"], "Backslash"],
    [["KC_SCLN", "KC_SEMICOLON"], "Semicolon"],
    [["KC_QUOT", "KC_QUOTE"], "Quote"],
    [["KC_GRV", "KC_GRAVE"], "Backquote"],
    [["KC_COMM", "KC_COMMA"], "Comma"],
    [["KC_DOT"], "Period"],
    [["KC_SLSH", "KC_SLASH"], "Slash"],
    [["KC_NUBS", "KC_NONUS_BACKSLASH"], "IntlBackslash"],
    [["KC_CAPS", "KC_CAPS_LOCK"], "CapsLock"],
    [["KC_PSCR", "KC_PRINT_SCREEN"], "PrintScreen"],
    [["KC_SCRL", "KC_SCROLL_LOCK"], "ScrollLock"],
    [["KC_PAUS", "KC_PAUSE", "KC_BRK"], "Pause"],
    [["KC_INS", "KC_INSERT"], "Insert"],
    [["KC_HOME"], "Home"],
    [["KC_PGUP", "KC_PAGE_UP"], "PageUp"],
    [["KC_DEL", "KC_DELETE"], "Delete"],
    [["KC_END"], "End"],
    [["KC_PGDN", "KC_PAGE_DOWN"], "PageDown"],
    [["KC_RGHT", "KC_RIGHT"], "ArrowRight"],
    [["KC_LEFT"], "ArrowLeft"],
    [["KC_DOWN"], "ArrowDown"],
    [["KC_UP"], "ArrowUp"],
    [["KC_APP", "KC_APPLICATION"], "ContextMenu"],
    [["KC_LCTL", "KC_LEFT_CTRL"], "ControlLeft"],
    [["KC_LSFT", "KC_LEFT_SHIFT"], "ShiftLeft"],
    [["KC_LALT", "KC_LOPT", "KC_LEFT_ALT"], "AltLeft"],
    [["KC_LGUI", "KC_LCMD", "KC_LWIN", "KC_LEFT_GUI"], "MetaLeft"],
    [["KC_RCTL", "KC_RIGHT_CTRL"], "ControlRight"],
    [["KC_RSFT", "KC_RIGHT_SHIFT"], "ShiftRight"],
    [["KC_RALT", "KC_ROPT", "KC_ALGR", "KC_RIGHT_ALT"], "AltRight"],
    [["KC_RGUI", "KC_RCMD", "KC_RWIN", "KC_RIGHT_GUI"], "MetaRight"],
    [["KC_INT1", "KC_INTERNATIONAL_1", "KC_RO"], "IntlRo"],
    [["KC_INT2", "KC_INTERNATIONAL_2", "KC_KANA"], "KanaMode"],
    [["KC_INT3", "KC_INTERNATIONAL_3", "KC_JYEN"], "IntlYen"],
    [["KC_INT4", "KC_INTERNATIONAL_4", "KC_HENK"], "Convert"],
    [["KC_INT5", "KC_INTERNATIONAL_5", "KC_MHEN"], "NonConvert"],
    [["KC_LNG1", "KC_LANGUAGE_1", "KC_LANG1", "KC_HAEN"], "Lang1"],
    [["KC_LNG2", "KC_LANGUAGE_2", "KC_LANG2", "KC_HANJ"], "Lang2"],
  ];
  for (const [keys, code] of names) for (const k of keys) m[k] = code;
  return m;
})();

/** 押すと修飾キーとして働くキーコードの、修飾の部分 → code */
const MOD: Record<string, string> = {
  LCTL: "ControlLeft",
  LSFT: "ShiftLeft",
  LALT: "AltLeft",
  LOPT: "AltLeft",
  LGUI: "MetaLeft",
  LCMD: "MetaLeft",
  LWIN: "MetaLeft",
  RCTL: "ControlRight",
  RSFT: "ShiftRight",
  RALT: "AltRight",
  ROPT: "AltRight",
  ALGR: "AltRight",
  RGUI: "MetaRight",
  RCMD: "MetaRight",
  RWIN: "MetaRight",
  C: "ControlLeft",
  S: "ShiftLeft",
  A: "AltLeft",
  G: "MetaLeft",
};

type Decoded = {
  /** 叩いたときの code。なければ null（層の切り替えなど） */
  tap: string | null;
  /** 押し続けたときの修飾キーの code（LCTL_T(KC_A) の ControlLeft など） */
  hold: string | null;
  /** tap がないときの表示名 */
  label: string;
};

/** QMK のキーコードを読む。LCTL_T(KC_A)・MT(MOD_LCTL, KC_A)・LT(1, KC_SPC)・LSFT(KC_1) などは中の基本のキーコードを使う */
export function decodeKeycode(raw: string): Decoded {
  const kc = raw.trim();
  if (BASIC[kc]) return { tap: BASIC[kc], hold: null, label: "" };
  const call = /^([A-Z0-9_]+)\((.*)\)$/.exec(kc);
  if (call) {
    const [, fn, body] = call;
    const args = body.split(",").map((a) => a.trim());
    const inner = decodeKeycode(args[args.length - 1]);
    let hold: string | null = null;
    const modTap = /^([A-Z]+)_T$/.exec(fn);
    if (modTap) hold = MOD[modTap[1]] ?? null;
    if (fn === "MT") hold = MOD[/^MOD_([A-Z]+)/.exec(args[0])?.[1] ?? ""] ?? null;
    if (inner.tap) return { tap: inner.tap, hold, label: "" };
    return { tap: null, hold, label: shortName(kc) };
  }
  return { tap: null, hold: null, label: shortName(kc) };
}

/** 基本のキーコードでないものの表示名。KC_TRNS などは空 */
function shortName(kc: string): string {
  if (/^(KC_NO|XXXXXXX|KC_TRNS|KC_TRANSPARENT|_______)$/.test(kc)) return "";
  const layer = /^(MO|TG|TO|TT|OSL|DF|LT)\((\d+)/.exec(kc);
  if (layer) return `${layer[1]}${layer[2]}`;
  return kc.replace(/^(KC_|QK_)/, "").slice(0, 6);
}

type QmkKey = { x: number; y: number; w?: number; h?: number; r?: number; rx?: number; ry?: number };

/** info.json の中身（QMK の API が返す {"keyboards": {名前: {...}}} の形も受ける） */
function keyboardInfo(json: unknown): Record<string, unknown> {
  if (typeof json !== "object" || json === null) throw new Error("キーボードの定義が JSON のオブジェクトではありません");
  const obj = json as Record<string, unknown>;
  if (typeof obj.keyboards === "object" && obj.keyboards !== null && !("layouts" in obj)) {
    const first = Object.values(obj.keyboards as Record<string, unknown>)[0];
    if (first) return keyboardInfo(first);
  }
  if (typeof obj.layouts !== "object" || obj.layouts === null) {
    throw new Error("キーボードの定義に layouts がありません。QMK の info.json か keyboard.json を選んでください");
  }
  return obj;
}

function keymapInfo(json: unknown): { layout: string | null; base: string[] } {
  if (typeof json !== "object" || json === null) throw new Error("キーマップが JSON のオブジェクトではありません");
  const obj = json as Record<string, unknown>;
  const layers = obj.layers;
  if (!Array.isArray(layers) || layers.length === 0 || !Array.isArray(layers[0])) {
    throw new Error("キーマップに layers がありません。QMK の keymap.json を選んでください");
  }
  const base = (layers[0] as unknown[]).map(String);
  return { layout: typeof obj.layout === "string" ? obj.layout : null, base };
}

/** 使う配置を選ぶ。キーマップが名前を書いていればそれ、なければキーの数が合うもの */
function pickLayout(info: Record<string, unknown>, keymap: { layout: string | null; base: string[] }): QmkKey[] {
  const layouts = info.layouts as Record<string, { layout?: unknown }>;
  const aliases = (info.layout_aliases ?? {}) as Record<string, string>;
  const keysOf = (name: string) => {
    const l = layouts[name]?.layout;
    return Array.isArray(l) ? (l as QmkKey[]) : null;
  };
  if (keymap.layout) {
    const found = keysOf(keymap.layout) ?? keysOf(aliases[keymap.layout] ?? "");
    if (found) return found;
  }
  const candidates = Object.keys(layouts)
    .map(keysOf)
    .filter((k): k is QmkKey[] => k !== null);
  const fit = candidates.find((k) => k.length === keymap.base.length);
  if (fit) return fit;
  if (keymap.layout) throw new Error(`キーボードの定義に、キーマップの使う配置 ${keymap.layout} がありません`);
  throw new Error("キーボードの定義に、キーマップとキーの数が合う配置がありません");
}

/** QMK のキーボードの定義とキーマップ（どちらも JSON の文字列）からキーボードを作る。読めなければ理由を書いた Error を投げる */
export function parseQmkKeyboard(infoText: string, keymapText: string, mac: boolean): { name: string; caps: KeyCap[] } {
  const parse = (text: string, what: string) => {
    try {
      return JSON.parse(text) as unknown;
    } catch {
      throw new Error(`${what}を JSON として読めません`);
    }
  };
  const info = keyboardInfo(parse(infoText, "キーボードの定義"));
  const keymap = keymapInfo(parse(keymapText, "キーマップ"));
  const keys = pickLayout(info, keymap);
  if (keys.length !== keymap.base.length) {
    throw new Error(`キーの数が合いません(配置は ${keys.length} 個、キーマップは ${keymap.base.length} 個)`);
  }
  const decoded = keymap.base.map(decodeKeycode);
  // 押し続けて修飾キーになるキーは、同じ修飾キーがほかにないときだけ、その修飾キーの回数もここで数える
  const taps = new Set(decoded.map((d) => d.tap).filter((t): t is string => t !== null));
  const caps = keys.map((k, i): KeyCap => {
    const d = decoded[i];
    const codes: string[] = [];
    if (d.tap) codes.push(d.tap);
    if (d.hold && !taps.has(d.hold)) {
      codes.push(d.hold);
      taps.add(d.hold);
    }
    const cap: KeyCap = { codes, label: d.tap ? keyLabel(d.tap, mac) : d.label, x: num(k.x), y: num(k.y) };
    if (k.w !== undefined && k.w !== 1) cap.w = num(k.w);
    if (k.h !== undefined && k.h !== 1) cap.h = num(k.h);
    if (k.r) {
      cap.r = num(k.r);
      cap.rx = num(k.rx ?? 0);
      cap.ry = num(k.ry ?? 0);
    }
    return cap;
  });
  const name = typeof info.keyboard_name === "string" ? info.keyboard_name : "";
  return { name, caps };
}

function num(v: unknown): number {
  const n = Number(v);
  if (!Number.isFinite(n)) throw new Error("キーの位置が数ではありません");
  return n;
}
