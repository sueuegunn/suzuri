import { useEffect, useRef, useState } from "react";
import { INPUT_HISTORY_SIZES, inputHistory, settings, type Appearance } from "./engine";
import { label, record, type Bindings } from "./shortcut";
import TypingStatsSettings from "./TypingStatsSettings";
import UserDictionarySettings from "./UserDictionarySettings";

const MAC = /Mac/i.test(navigator.userAgent);

type Tab = "general" | "dictionary" | "typing";
const TABS: { key: Tab; title: string }[] = [
  { key: "general", title: "一般" },
  { key: "dictionary", title: "ユーザー辞書" },
  { key: "typing", title: "キー統計" },
];

const ROWS: { kind: keyof Bindings; title: string }[] = [
  { kind: "new", title: "新しく入力する" },
  { kind: "previous", title: "前回の状態を直す" },
];

/** 見た目の設定の項目。範囲は Rust 側の Appearance と合わせる */
const SLIDERS: { key: keyof Appearance; title: string; min: number; max: number; step: number }[] = [
  { key: "textScale", title: "文字の大きさ", min: 70, max: 200, step: 10 },
  { key: "opacity", title: "背景の不透明度", min: 30, max: 100, step: 5 },
];

/** つまみを動かしている間は保存せず、止めてからまとめて保存する */
const APPEARANCE_SAVE_MS = 300;

/** トレイの「設定…」から開くウィンドウ。「一般」と「ユーザー辞書」のタブに分ける */
export default function Settings() {
  const [tab, setTab] = useState<Tab>("general");
  const [bindings, setBindings] = useState<Bindings | null>(null);
  const [recording, setRecording] = useState<keyof Bindings | null>(null);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const [appearance, setAppearance] = useState<Appearance | null>(null);
  const [keepPasted, setKeepPasted] = useState<boolean | null>(null);
  const [historySize, setHistorySize] = useState<number | null>(null);
  const appearanceTimer = useRef<number | undefined>(undefined);
  const recordingRef = useRef(recording);
  recordingRef.current = recording;

  useEffect(() => {
    settings.get().then(setBindings);
    settings.getAppearance().then(setAppearance);
    settings.getKeepPastedInClipboard().then(setKeepPasted);
    inputHistory.getSize().then(setHistorySize);
  }, []);

  const changeHistorySize = (size: number) => {
    const before = historySize;
    setHistorySize(size);
    inputHistory.setSize(size).catch((e) => {
      setHistorySize(before);
      setMessage({ text: String(e), error: true });
    });
  };

  const clearHistory = () =>
    inputHistory
      .clear()
      .then(() => setMessage({ text: "入力の履歴をリセットしました", error: false }))
      .catch((e) => setMessage({ text: String(e), error: true }));

  const changeKeepPasted = (keep: boolean) => {
    setKeepPasted(keep);
    settings.setKeepPastedInClipboard(keep).catch((e) => {
      setKeepPasted(!keep);
      setMessage({ text: String(e), error: true });
    });
  };

  const stop = () => {
    setRecording(null);
    settings.resume();
  };

  const start = (kind: keyof Bindings) => {
    setMessage(null);
    setRecording(kind);
    // 登録したままだと、今のショートカットを押したときにオーバーレイが開いてしまい記録できない
    settings.suspend();
  };

  const save = async (next: Bindings | undefined, done: string) => {
    try {
      setBindings(await settings.set(next));
      setMessage({ text: done, error: false });
    } catch (e) {
      setMessage({ text: String(e), error: true });
    }
  };

  const changeAppearance = (next: Appearance) => {
    setAppearance(next);
    window.clearTimeout(appearanceTimer.current);
    appearanceTimer.current = window.setTimeout(() => {
      settings.setAppearance(next).catch((e) => setMessage({ text: String(e), error: true }));
    }, APPEARANCE_SAVE_MS);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const kind = recordingRef.current;
      if (!kind || !bindings) return;
      // ブラウザの機能（Ctrl+R の再読み込みなど）を動かさない
      e.preventDefault();
      if (e.code === "Escape" && !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey) {
        stop();
        return;
      }
      const r = record(e);
      if (r.kind === "pending") return;
      if (r.kind === "needsModifier") {
        setMessage({ text: `${MAC ? "Control・Option・Cmd" : "Ctrl・Alt"} のどれかと一緒に押してください`, error: true });
        return;
      }
      stop();
      save({ ...bindings, [kind]: r.accelerator }, "変更しました");
    };
    // 記録中にウィンドウから離れたら、記録をやめてショートカットを戻す
    const onBlur = () => recordingRef.current && stop();
    window.addEventListener("keydown", onKey);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("blur", onBlur);
    };
  }, [bindings]);

  const general = (
    <>
      <h1>ショートカット</h1>
      {ROWS.map(({ kind, title }) => (
        <div className="settings-row" key={kind}>
          <span>{title}</span>
          <button
            className={"shortcut-field" + (recording === kind ? " recording" : "")}
            onClick={() => (recording === kind ? stop() : start(kind))}
          >
            {recording === kind ? "キーを押してください（Esc でやめる）" : bindings ? label(bindings[kind], MAC) : "…"}
          </button>
        </div>
      ))}
      <p className={"settings-message" + (message?.error ? " error" : "")}>{message?.text ?? ""}</p>
      <div className="settings-actions">
        <button onClick={() => save(undefined, "既定に戻しました")} disabled={recording !== null}>
          既定に戻す
        </button>
      </div>
      <h1>貼り付け</h1>
      <label className="settings-row">
        <span>貼り付けたあともクリップボードに残す</span>
        <input
          type="checkbox"
          checked={keepPasted ?? false}
          disabled={keepPasted === null || recording !== null}
          onChange={(e) => changeKeepPasted(e.target.checked)}
        />
      </label>
      <h1>入力の履歴</h1>
      <div className="settings-row">
        <span>保存する件数</span>
        <div className="segmented settings-control">
          {INPUT_HISTORY_SIZES.map((size) => (
            <button
              key={size}
              className={historySize === size ? "selected" : ""}
              disabled={historySize === null || recording !== null}
              onClick={() => changeHistorySize(size)}
            >
              {`${size}件`}
            </button>
          ))}
        </div>
      </div>
      <div className="settings-row">
        <span>保存した入力と前回の状態</span>
        <button onClick={clearHistory} disabled={recording !== null}>
          リセット
        </button>
      </div>
      <h1>見た目</h1>
      {SLIDERS.map(({ key, title, min, max, step }) => (
        <div className="settings-row" key={key}>
          <span>{title}</span>
          <span className="settings-control">
            <input
              type="range"
              min={min}
              max={max}
              step={step}
              value={appearance?.[key] ?? min}
              disabled={!appearance || recording !== null}
              onChange={(e) => appearance && changeAppearance({ ...appearance, [key]: Number(e.target.value) })}
            />
            <span className="range-value">{appearance ? `${appearance[key]}%` : ""}</span>
          </span>
        </div>
      ))}
      <div className="settings-row">
        <span>ウィンドウの位置と大きさ</span>
        <button
          onClick={() =>
            settings
              .resetWindowGeometry()
              .then(() => setMessage({ text: "位置と大きさを元に戻しました", error: false }))
              .catch((e) => setMessage({ text: String(e), error: true }))
          }
          disabled={recording !== null}
        >
          元に戻す
        </button>
      </div>
    </>
  );

  return (
    <div className="settings">
      <div className="segmented settings-tabs">
        {TABS.map(({ key, title }) => (
          <button
            key={key}
            className={tab === key ? "selected" : ""}
            onClick={() => setTab(key)}
            // 記録中はショートカットの登録を外しているので、記録を終えるまで切り替えない
            disabled={recording !== null}
          >
            {title}
          </button>
        ))}
      </div>
      {tab === "dictionary" ? (
        <UserDictionarySettings />
      ) : tab === "typing" ? (
        <TypingStatsSettings disabled={recording !== null} />
      ) : (
        general
      )}
    </div>
  );
}
