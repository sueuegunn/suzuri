import { useEffect, useLayoutEffect, useRef, useState, type ChangeEvent } from "react";
import { listen } from "@tauri-apps/api/event";
import { charOfCode, codeOfChar, confusedPairs, confusions, involvement } from "./confusion";
import { typingStats, type KeyboardLayout } from "./engine";
import { customKeyboardFrom, parseQmkKeyboard, type CustomKeyboard } from "./customKeyboard";
import { BUILTIN_LAYOUTS, builtinKeyCaps, capCenter, capsBounds, codeLabel, type KeyCap } from "./keyboardLayouts";
import { correctionLabel, type TypingStats } from "./typingStats";

const MAC = /Mac/i.test(navigator.userAgent);


/**
 * キーボードの絵で見せるもの。presses は押した回数、subs は別のキーと間違えた割合、
 * extra は余分に打って消した割合、missing は打ち忘れて足した割合
 */
type View = "presses" | "subs" | "extra" | "missing";
const VIEWS: { key: View; title: string }[] = [
  { key: "subs", title: "間違い" },
  { key: "extra", title: "打ちすぎ" },
  { key: "missing", title: "打ち忘れ" },
  { key: "presses", title: "よく押すキー" },
];

/** 絵のキーの隙間（キー1個分を 1 とした単位） */
const GAP = 0.08;
/** 打ち直しの表に出す組の数 */
const CORRECTION_ROWS = 50;
/** 取り違えの割合を出すのに要る、押した回数。少ないと割合がぶれるので、届くまでは色を付けない */
const MIN_PRESSES = 30;
/** キーを選んでいないときに線を引く、間違いの多い組の数 */
const PAIR_LINES = 12;
/** キーに乗せたときに吹き出しに出して線を引く、間違えた組の数 */
const TOOLTIP_PAIRS = 5;
/** 取り違えの線の太さ（キー1個分を 1 とした単位）。回数の一番多い線を MAX にする */
const LINE_MIN = 0.04;
const LINE_MAX = 0.22;

/**
 * 設定画面の「キー統計」のタブ。オーバーレイで押したキーの回数をキーボードの図の濃さで、
 * 打ってすぐ打ち直した組を回数の多い順の表で見せる。図は「間違い」「打ちすぎ」「打ち忘れ」に切り替えると、
 * キーごとのその割合を濃さで見せる。「間違い」では間違えやすい組に線を引き、キーにマウスを乗せると、
 * そのキーと間違えた相手すべてに線を引く。
 * 集めるかどうかもここで選ぶ（既定は集めない）
 */
export default function TypingStatsSettings({ disabled }: { disabled: boolean }) {
  const [collect, setCollect] = useState<boolean | null>(null);
  const [layout, setLayout] = useState<KeyboardLayout>("rowStaggered");
  const [view, setView] = useState<View>("subs");
  /** 間違いの表示でマウスを乗せているキー（打った文字、小文字）。そのキーと間違えた相手すべてに線を引く */
  const [hovered, setHovered] = useState<string | null>(null);
  /** 吹き出しを出しているキーと、マウスの位置（ウィンドウの座標） */
  const [tip, setTip] = useState<{ cap: KeyCap; x: number; y: number } | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const [stats, setStats] = useState<TypingStats | null>(null);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const [customs, setCustoms] = useState<CustomKeyboard[]>([]);
  /** キーボードを登録するフォームを開いているか */
  const [registering, setRegistering] = useState(false);

  useEffect(() => {
    typingStats.getCollect().then(setCollect);
    typingStats.getLayout().then(setLayout);
    typingStats
      .getCustomKeyboards()
      .then((list) => setCustoms(list.map(customKeyboardFrom).filter((k): k is CustomKeyboard => k !== null)));
    const load = () => typingStats.get().then(setStats);
    load();
    // オーバーレイを閉じて記録が増えたら、開いたままでも描き直す
    const unlisten = listen("typing-stats", load);
    return () => {
      unlisten.then((f) => f());
    };
  }, []);

  const fail = (e: unknown) => setMessage({ text: String(e), error: true });

  const changeCollect = (next: boolean) => {
    setCollect(next);
    typingStats.setCollect(next).catch((e) => {
      setCollect(!next);
      fail(e);
    });
  };

  const changeLayout = (next: KeyboardLayout) => {
    const before = layout;
    setLayout(next);
    typingStats.setLayout(next).catch((e) => {
      setLayout(before);
      fail(e);
    });
  };

  const register = (keyboard: CustomKeyboard) => {
    const next = [...customs, keyboard];
    typingStats
      .setCustomKeyboards(next)
      .then(() => {
        setCustoms(next);
        setRegistering(false);
        changeLayout(keyboard.id);
        setMessage({ text: `${keyboard.name} を登録しました`, error: false });
      })
      .catch(fail);
  };

  const removeCustom = (id: string) => {
    const next = customs.filter((k) => k.id !== id);
    typingStats
      .setCustomKeyboards(next)
      .then(() => {
        setCustoms(next);
        if (layout === id) changeLayout(BUILTIN_LAYOUTS[0].key);
      })
      .catch(fail);
  };

  const changeView = (next: View) => {
    setView(next);
  };

  const clear = () =>
    typingStats
      .clear()
      .then(() => {
        setMessage({ text: "キー統計をリセットしました", error: false });
      })
      .catch(fail);

  const keys = stats?.keys ?? {};
  const custom = customs.find((k) => k.id === layout);
  const caps = custom ? custom.caps : builtinKeyCaps(layout, MAC);
  const countOf = (cap: KeyCap) => cap.codes.reduce((sum, c) => sum + (keys[c] ?? 0), 0);
  const max = Math.max(0, ...caps.map(countOf));
  const shown = new Set(caps.flatMap((cap) => cap.codes));
  const others = Object.entries(keys)
    .filter(([code]) => !shown.has(code))
    .sort((a, b) => b[1] - a[1]);
  const bounds = capsBounds(caps);
  const corrections = stats?.corrections ?? [];

  // 取り違え。キーの絵とは打った文字で結びつける（US 配列の位置）
  const conf = confusions(corrections);
  const involved = involvement(conf);
  const capOfChar = (ch: string) => {
    const code = codeOfChar(ch);
    return code ? caps.find((cap) => cap.codes.includes(code)) : undefined;
  };
  /** キーで打つ文字。文字を打たないキー（Shift など）なら null */
  const charOfCap = (cap: KeyCap) => cap.codes.map(charOfCode).find((ch) => ch !== null) ?? null;
  /** 見ている種類の、キーごとの回数 */
  const missCount = (ch: string) =>
    view === "subs" ? (involved.get(ch) ?? 0) : view === "extra" ? (conf.extra.get(ch) ?? 0) : (conf.missing.get(ch) ?? 0);
  /** キーごとの、押した回数に対する割合。押した回数が足りなければ null */
  const rateOf = (cap: KeyCap) => {
    const ch = charOfCap(cap);
    const presses = countOf(cap);
    if (!ch || presses < MIN_PRESSES) return null;
    return missCount(ch) / presses;
  };
  const maxRate = view === "presses" ? 0 : Math.max(0, ...caps.map((cap) => rateOf(cap) ?? 0));

  const heatOf = (cap: KeyCap) => {
    if (view === "presses") return max > 0 ? countOf(cap) / max : 0;
    const rate = rateOf(cap);
    return rate !== null && maxRate > 0 ? rate / maxRate : 0;
  };

  const MISS_NAME = { subs: "間違い", extra: "打ちすぎ", missing: "打ち忘れ" } as const;
  /** キーに乗せたときの吹き出しの中身。1行目は太字で、組の行は割合を右寄せで揃える */
  const tipOf = (cap: KeyCap): TipContent => {
    const name = cap.label || "Space";
    const pressed = countOf(cap);
    if (view === "presses") return { head: `${name}: ${pressed.toLocaleString()}回`, rows: [] };
    const ch = charOfCap(cap);
    const n = ch ? missCount(ch) : 0;
    const rate = rateOf(cap);
    const head =
      rate === null
        ? `${name}: ${MISS_NAME[view]} ${ratio(n, pressed)}`
        : `${name}: ${MISS_NAME[view]} ${percent(rate)}(${ratio(n, pressed)})`;
    const note = rate === null && ch ? `押した回数が ${MIN_PRESSES}回に届くまで割合は出しません` : undefined;
    if (view !== "subs" || !ch) return { head, note, rows: [] };
    // 間違えた相手を、線と同じく組の割合の高いものから TOOLTIP_PAIRS 個添える。向きは分けない
    const rows = allLines
      .filter((p) => p.keys.includes(ch))
      .slice(0, TOOLTIP_PAIRS)
      .map(({ keys, count, presses, rate }) => ({
        label: `${ch} ↔ ${keys[0] === ch ? keys[1] : keys[0]}`,
        percent: percent(rate),
        ratio: `(${ratio(count, presses)})`,
      }));
    return { head, note, rows };
  };

  // 間違いの線。色と同じく割合で選ぶ。組の割合は、押した回数の少ないほうのキーに対する間違えた回数。
  // どちらかのキーの押した回数が MIN_PRESSES に届かない組は引かない。
  // マウスを乗せたキーがあれば、そのキーと間違えた相手のうち吹き出しに出す上位 TOOLTIP_PAIRS 個（濃く引く）。なければ割合の高い組から PAIR_LINES 個（薄く引く）
  const allLines = confusedPairs(conf)
    .map((p) => {
      const [a, b] = [capOfChar(p.keys[0]), capOfChar(p.keys[1])];
      if (!a || !b || a === b) return null;
      const presses = Math.min(countOf(a), countOf(b));
      if (presses < MIN_PRESSES) return null;
      return { ...p, a, b, presses, rate: p.count / presses };
    })
    .filter((p) => p !== null)
    .sort((x, y) => y.rate - x.rate);
  const lines = hovered
    ? allLines.filter((p) => p.keys.includes(hovered)).slice(0, TOOLTIP_PAIRS)
    : allLines.slice(0, PAIR_LINES);
  const maxLine = Math.max(0, ...lines.map((p) => p.rate));
  const hoveredCap = hovered ? capOfChar(hovered) : undefined;

  return (
    <div className="typing-stats">
      <label className="settings-row">
        <span>オーバーレイで押したキーを記録する</span>
        <input
          type="checkbox"
          checked={collect ?? false}
          disabled={collect === null || disabled}
          onChange={(e) => changeCollect(e.target.checked)}
        />
      </label>
      <p className="settings-note">
        押したキーの回数と、打ってすぐ打ち直したキーの組(かな3文字分まで)だけを数えます。打った文そのものは残しません。
      </p>
      <div className="settings-row">
        <span>キーの並び</span>
        <div className="layout-picker">
          <select value={layout} onChange={(e) => changeLayout(e.target.value)} disabled={disabled} aria-label="キーの並び">
            {BUILTIN_LAYOUTS.map(({ key, title }) => (
              <option key={key} value={key}>
                {title}
              </option>
            ))}
            {customs.length > 0 && (
              <optgroup label="登録したキーボード">
                {customs.map((k) => (
                  <option key={k.id} value={k.id}>
                    {k.name}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
          {custom && (
            <button onClick={() => removeCustom(custom.id)} disabled={disabled}>
              削除
            </button>
          )}
          <button onClick={() => setRegistering(!registering)} disabled={disabled} className={registering ? "selected" : ""}>
            登録…
          </button>
        </div>
      </div>
      {registering && <KeyboardRegisterForm onRegister={register} onError={fail} disabled={disabled} />}
      <div className="settings-row">
        <span>表示</span>
        <div className="segmented">
          {VIEWS.map(({ key, title }) => (
            <button key={key} className={view === key ? "selected" : ""} onClick={() => changeView(key)} disabled={disabled}>
              {title}
            </button>
          ))}
        </div>
      </div>
      <svg
        ref={svgRef}
        className="keyboard"
        viewBox={`${bounds.minX - GAP} ${bounds.minY - GAP} ${bounds.maxX - bounds.minX + GAP * 2} ${bounds.maxY - bounds.minY + GAP * 2}`}
        role="img"
        aria-label={view === "presses" ? "キーごとの押した回数" : `キーごとの${MISS_NAME[view]}の割合`}
      >
        {caps.map((cap) => {
          const t = heatOf(cap);
          const w = cap.w ?? 1;
          const h = cap.h ?? 1;
          return (
            <g
              key={`${cap.codes.join()}\t${cap.x}\t${cap.y}\t${cap.r ?? 0}`}
              onMouseEnter={(e) => {
                setHovered(view === "subs" ? charOfCap(cap) : null);
                // 吹き出しは線と重ならないよう図のすぐ下に出す。横はキーの中央に合わせる
                const key = e.currentTarget.getBoundingClientRect();
                const svg = svgRef.current?.getBoundingClientRect();
                setTip({ cap, x: key.left + key.width / 2, y: svg?.bottom ?? key.bottom });
              }}
              onMouseLeave={() => {
                setHovered(null);
                setTip(null);
              }}
              transform={cap.r ? `rotate(${cap.r} ${cap.rx ?? 0} ${cap.ry ?? 0})` : undefined}
            >
              <rect
                x={cap.x + GAP / 2}
                y={cap.y + GAP / 2}
                width={w - GAP}
                height={h - GAP}
                rx={0.12}
                className={"key" + (cap === hoveredCap ? " focused" : "")}
                style={{ fill: `color-mix(in srgb, var(--heat) ${Math.round(t * 100)}%, var(--button-bg))` }}
              />
              <text
                x={cap.x + w / 2}
                y={cap.y + h / 2}
                className={"key-label" + (t > 0.55 ? " strong" : "")}
                fontSize={cap.label.length > 2 ? 0.26 : 0.34}
              >
                {cap.label}
              </text>
            </g>
          );
        })}
        {view === "subs" &&
          lines.map(({ keys: [x, y], rate, a, b }) => {
            const [p, q] = [capCenter(a), capCenter(b)];
            return (
              <line
                key={`${x}\t${y}`}
                className={"confusion-line" + (hovered ? " strong" : "")}
                x1={p.x}
                y1={p.y}
                x2={q.x}
                y2={q.y}
                strokeWidth={LINE_MIN + (LINE_MAX - LINE_MIN) * (rate / maxLine)}
              />
            );
          })}
      </svg>
      {tip && <Tooltip x={tip.x} y={tip.y} content={tipOf(tip.cap)} />}
      <div className="heat-legend">
        <span>{view === "presses" ? "少ない" : "低い"}</span>
        <span className="heat-scale" />
        {view === "presses" ? (
          <span>多い{max > 0 ? `(最多 ${max.toLocaleString()}回)` : ""}</span>
        ) : (
          <span>高い{maxRate > 0 ? `(最多 ${(maxRate * 100).toFixed(1)}%)` : ""} 押した回数に対する割合</span>
        )}
      </div>
      {/* 図にないキー。ほかのタブの説明と同じ2行分の高さにして、下の表の位置をそろえる。なければ空ける */}
      {view === "presses" && (
        <div className="settings-note view-note other-keys">
          {others.length > 0 && <span className="other-keys-title">図にないキー</span>}
          {/* 多い順。2行に収まらない分は隠す */}
          <span className="other-keys-list">
            {others.map(([code, n], i) => (
              <span className="other-key" key={code}>
                {codeLabel(code)}: {n.toLocaleString()}回{i < others.length - 1 ? "、" : ""}
              </span>
            ))}
          </span>
        </div>
      )}
      {/* 間違いの説明。打ちすぎ・打ち忘れでは同じ高さを空けて、下の表の位置をそろえる */}
      {view !== "presses" && (
        <p className="settings-note view-note">
          {view !== "subs"
            ? null
            : allLines.length === 0
            ? "まだ間違いの記録がありません"
            : (
              <>
                線が太いほど、その2つのキーを間違える割合が高い。
                <br />
                キーにマウスオーバーすると、そのキーと間違えやすい相手に線を引きます
              </>
            )}
        </p>
      )}
      <h1>よくある打ち直し</h1>
      <div className="correction-list">
        {stats && corrections.length === 0 && <p className="user-word-empty">まだ記録がありません</p>}
        {corrections.slice(0, CORRECTION_ROWS).map((c) => (
          <div className="correction" key={`${c.mode}\t${c.from}\t${c.to}`}>
            <span className="correction-from">{correctionLabel(c.from, c.mode)}</span>
            <span className="correction-arrow">→</span>
            <span className="correction-to">{correctionLabel(c.to, c.mode)}</span>
            <span className="correction-count">{c.count.toLocaleString()}回</span>
          </div>
        ))}
      </div>
      <p className={"settings-message" + (message?.error ? " error" : "")}>{message?.text ?? ""}</p>
      <div className="settings-row">
        <span>キー統計をすべて消す</span>
        <button onClick={clear} disabled={disabled}>
          リセット
        </button>
      </div>
    </div>
  );
}

/**
 * QMK のキーボードの定義（info.json・keyboard.json）とキーマップ（keymap.json）を選んで登録するフォーム。
 * キーマップの一番下の層のキーを、定義にあるキーの位置に置く
 */
function KeyboardRegisterForm({
  onRegister,
  onError,
  disabled,
}: {
  onRegister: (keyboard: CustomKeyboard) => void;
  onError: (e: unknown) => void;
  disabled: boolean;
}) {
  const [name, setName] = useState("");
  const [info, setInfo] = useState<{ file: string; text: string } | null>(null);
  const [keymap, setKeymap] = useState<{ file: string; text: string } | null>(null);

  const pick = (set: (v: { file: string; text: string } | null) => void) => (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return set(null);
    file.text().then((text) => set({ file: file.name, text }), onError);
  };

  const submit = () => {
    if (!info || !keymap) return;
    try {
      const parsed = parseQmkKeyboard(info.text, keymap.text, MAC);
      const id = `custom:${Date.now().toString(36)}`;
      onRegister({ id, name: name.trim() || parsed.name || "登録したキーボード", caps: parsed.caps });
    } catch (e) {
      onError(e instanceof Error ? e.message : e);
    }
  };

  return (
    <div className="keyboard-register">
      <p className="settings-note">
        QMK のキーボードの定義とキーマップの JSON を選びます。キーマップの一番下の層のキーを図に出します。
      </p>
      <label className="settings-row">
        <span>名前</span>
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="定義にある名前" disabled={disabled} />
      </label>
      <label className="settings-row">
        <span>キーボードの定義(info.json・keyboard.json)</span>
        <input type="file" accept=".json,application/json" onChange={pick(setInfo)} disabled={disabled} />
      </label>
      <label className="settings-row">
        <span>キーマップ(keymap.json)</span>
        <input type="file" accept=".json,application/json" onChange={pick(setKeymap)} disabled={disabled} />
      </label>
      <div className="settings-actions">
        <button onClick={submit} disabled={disabled || !info || !keymap}>
          登録
        </button>
      </div>
    </div>
  );
}

/** 割合の表示（12.3%） */
function percent(rate: number): string {
  return `${(rate * 100).toFixed(1)}%`;
}

/** 回数の比の表示（9/100回） */
function ratio(count: number, presses: number): string {
  return `${count.toLocaleString()}/${presses.toLocaleString()}回`;
}

type TipContent = {
  head: string;
  /** 1行目の下に添える注意書き */
  note?: string;
  rows: { label: string; percent: string; ratio: string }[];
};

/** 吹き出し。(x, y) を上辺の中央にして出し、ウィンドウからはみ出すときは内側にずらす */
function Tooltip({ x, y, content }: { x: number; y: number; content: TipContent }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: x, top: y });

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const OFFSET = 4;
    const MARGIN = 4;
    const { width, height } = el.getBoundingClientRect();
    const left = Math.max(MARGIN, Math.min(x - width / 2, window.innerWidth - MARGIN - width));
    const top = Math.max(MARGIN, Math.min(y + OFFSET, window.innerHeight - MARGIN - height));
    setPos({ left, top });
  }, [x, y, content.head, content.rows.length]);

  return (
    <div ref={ref} className="key-tooltip" style={pos} role="tooltip">
      <div className="key-tooltip-head">{content.head}</div>
      {content.note && <div className="key-tooltip-note">{content.note}</div>}
      {content.rows.length > 0 && (
        <div className="key-tooltip-rows">
          {content.rows.map((r) => (
            <div className="key-tooltip-row" key={r.label}>
              <span>{r.label}</span>
              <span className="key-tooltip-num">{r.percent}</span>
              <span className="key-tooltip-num">{r.ratio}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
