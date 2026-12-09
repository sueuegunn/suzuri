import { describe, expect, it } from "vitest";
import { customKeyboardFrom, decodeKeycode, parseQmkKeyboard } from "./customKeyboard";

const info = JSON.stringify({
  keyboard_name: "Test 4",
  layouts: {
    LAYOUT_other: { layout: [{ matrix: [0, 0], x: 0, y: 0 }] },
    LAYOUT: {
      layout: [
        { matrix: [0, 0], x: 0, y: 0 },
        { matrix: [0, 1], x: 1, y: 0.25, w: 1.5 },
        { matrix: [0, 2], x: 3, y: 0, h: 2 },
        { matrix: [0, 3], x: 4, y: 1, r: 15, rx: 4, ry: 1 },
      ],
    },
  },
  layout_aliases: { LAYOUT_alias: "LAYOUT" },
});

describe("decodeKeycode", () => {
  it("基本のキーコードを code にする", () => {
    expect(decodeKeycode("KC_A").tap).toBe("KeyA");
    expect(decodeKeycode("KC_SEMICOLON").tap).toBe("Semicolon");
    expect(decodeKeycode("KC_LNG1").tap).toBe("Lang1");
    expect(decodeKeycode("KC_INT5").tap).toBe("NonConvert");
  });

  it("モッドタップとレイヤータップは叩いたときのキーと押し続けたときの修飾を取る", () => {
    expect(decodeKeycode("LCTL_T(KC_A)")).toMatchObject({ tap: "KeyA", hold: "ControlLeft" });
    expect(decodeKeycode("MT(MOD_RSFT, KC_SCLN)")).toMatchObject({ tap: "Semicolon", hold: "ShiftRight" });
    expect(decodeKeycode("LT(1, KC_SPC)")).toMatchObject({ tap: "Space", hold: null });
    expect(decodeKeycode("LSFT(KC_1)").tap).toBe("Digit1");
  });

  it("文字を打たないキーは名前だけ", () => {
    expect(decodeKeycode("MO(2)")).toMatchObject({ tap: null, label: "MO2" });
    expect(decodeKeycode("KC_NO")).toMatchObject({ tap: null, label: "" });
    expect(decodeKeycode("_______")).toMatchObject({ tap: null, label: "" });
  });
});

describe("parseQmkKeyboard", () => {
  it("キーマップの使う配置に、一番下の層のキーを置く", () => {
    const keymap = JSON.stringify({
      layout: "LAYOUT",
      layers: [
        ["KC_Q", "LGUI_T(KC_SPC)", "KC_ENT", "MO(1)"],
        ["KC_1", "KC_2", "KC_3", "KC_4"],
      ],
    });
    const { name, caps } = parseQmkKeyboard(info, keymap, false);
    expect(name).toBe("Test 4");
    expect(caps).toEqual([
      { codes: ["KeyQ"], label: "Q", x: 0, y: 0 },
      { codes: ["Space", "MetaLeft"], label: "", x: 1, y: 0.25, w: 1.5 },
      { codes: ["Enter"], label: "Enter", x: 3, y: 0, h: 2 },
      { codes: [], label: "MO1", x: 4, y: 1, r: 15, rx: 4, ry: 1 },
    ]);
  });

  it("押し続けたときの修飾キーは、同じ修飾キーがほかにあれば数えない", () => {
    const keymap = JSON.stringify({ layout: "LAYOUT", layers: [["LSFT_T(KC_A)", "KC_B", "KC_C", "KC_LSFT"]] });
    const { caps } = parseQmkKeyboard(info, keymap, false);
    expect(caps[0].codes).toEqual(["KeyA"]);
    expect(caps[3].codes).toEqual(["ShiftLeft"]);
  });

  it("配置の名前は別名でも、なければキーの数で選ぶ", () => {
    const layers = [["KC_A", "KC_B", "KC_C", "KC_D"]];
    expect(parseQmkKeyboard(info, JSON.stringify({ layout: "LAYOUT_alias", layers }), false).caps).toHaveLength(4);
    expect(parseQmkKeyboard(info, JSON.stringify({ layers }), false).caps).toHaveLength(4);
  });

  it("QMK の API が返す形も読める", () => {
    const wrapped = JSON.stringify({ keyboards: { "test/4": JSON.parse(info) } });
    const keymap = JSON.stringify({ layers: [["KC_A", "KC_B", "KC_C", "KC_D"]] });
    expect(parseQmkKeyboard(wrapped, keymap, false).name).toBe("Test 4");
  });

  it("読めないときは理由を返す", () => {
    expect(() => parseQmkKeyboard("{", "{}", false)).toThrow("キーボードの定義を JSON として読めません");
    expect(() => parseQmkKeyboard("{}", "{}", false)).toThrow("layouts がありません");
    expect(() => parseQmkKeyboard(info, JSON.stringify({ layout: "LAYOUT", layers: [["KC_A", "KC_B"]] }), false)).toThrow("キーの数が合いません");
  });
});

describe("customKeyboardFrom", () => {
  it("保存したものを読み戻し、形が違うものは捨てる", () => {
    const k = { id: "custom:x", name: "A", caps: [{ codes: ["KeyA"], label: "A", x: 0, y: 0, r: 10, rx: 1, ry: 1 }] };
    expect(customKeyboardFrom(JSON.parse(JSON.stringify(k)))).toEqual(k);
    expect(customKeyboardFrom({ ...k, id: "x" })).toBeNull();
    expect(customKeyboardFrom({ ...k, caps: [{ codes: "KeyA" }] })).toBeNull();
  });
});
