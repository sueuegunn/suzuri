import { useEffect, useRef, useState } from "react";
import { INPUT_HISTORY_SIZES, inputHistory, settings, type Appearance, type StartInputMode, type Theme } from "./engine";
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

const START_INPUT_MODES: { key: StartInputMode; title: string }[] = [
  { key: "kana", title: "かな" },
  { key: "alnum", title: "英数" },
  { key: "matchIme", title: "IME に合わせる" },
];

const THEMES: { key: Theme; title: string }[] = [
  { key: "system", title: "OS に合わせる" },
  { key: "light", title: "ライト" },
  { key: "dark", title: "ダーク" },
];

/** 見た目の設定の項目。範囲は Rust 側の Appearance と合わせる */
const SLIDERS: { key: keyof Appearance; title: string; min: number; max: number; step: number }[] = [
  { key: "textScale", title: "文字の大きさ", min: 70, max: 200, step: 10 },
  { key: "opacity", title: "背景の不透明度", min: 30, max: 100, step: 5 },
];

/** つまみを動かしている間は保存せず、止めてからまとめて保存する */
const APPEARANCE_SAVE_MS = 300;

/** トレイの「設定…」から開くウィンドウ。「一般」「ユーザー辞書」「キー統計」のタブに分ける */
export default function Settings() {
  const [tab, setTab] = useState<Tab>("general");
  const [bindings, setBindings] = useState<Bindings | null>(null);
  const [recording, setRecording] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const [appearance, setAppearance] = useState<Appearance | null>(null);
  const [keepPasted, setKeepPasted] = useState<boolean | null>(null);
  const [historySize, setHistorySize] = useState<number | null>(null);
  const [startInputMode, setStartInputMode] = useState<StartInputMode | null>(null);
  const [theme, setTheme] = useState<Theme | null>(null);
  const [autostart, setAutostart] = useState<boolean | null>(null);
  /** 学習のリセットを押して、消すかどうかを確かめている間 */
  const [confirmingReset, setConfirmingReset] = useState(false);
  const appearanceTimer = useRef<number | undefined>(undefined);
  const recordingRef = useRef(recording);
  recordingRef.current = recording;

  useEffect(() => {
    settings.get().then(setBindings);
    settings.getAppearance().then(setAppearance);
    settings.getKeepPastedInClipboard().then(setKeepPasted);
    inputHistory.getSize().then(setHistorySize);
    settings.getStartInputMode().then(setStartInputMode);
    settings.getTheme().then(setTheme);
    settings.getAutostart().then(setAutostart);
  }, []);

  /** 画面を先に変えてから保存し、保存できなければ元に戻して理由を出す */
  const change = <T,>(before: T, next: T, show: (value: T) => void, store: (value: T) => Promise<void>) => {
    show(next);
    store(next).catch((e) => {
      show(before);
      setMessage({ text: String(e), error: true });
    });
  };

  const resetLearning = () => {
    setConfirmingReset(false);
    settings
      .resetLearning()
      .then(() => setMessage({ text: "学習をリセットしました", error: false }))
      .catch((e) => setMessage({ text: String(e), error: true }));
  };

  const clearHistory = () =>
    inputHistory
      .clear()
      .then(() => setMessage({ text: "入力の履歴をリセットしました", error: false }))
      .catch((e) => setMessage({ text: String(e), error: true }));

  const stop = () => {
    setRecording(false);
    setMessage(null);
    settings.resume();
  };

  const start = () => {
    setMessage({ text: "使いたい組み合わせを押してください（Esc でやめる）", error: false });
    setRecording(true);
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
      if (!recordingRef.current) return;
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
      save({ new: r.accelerator }, "変更しました");
    };
    // 記録中にウィンドウから離れたら、記録をやめてショートカットを戻す
    const onBlur = () => recordingRef.current && stop();
    window.addEventListener("keydown", onKey);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("blur", onBlur);
    };
  }, []);

  const general = (
    <div className="settings-general">
      <h1>ショートカット</h1>
      <div className="settings-row">
        <span>新しく入力する</span>
        <div className="settings-control shortcut-control">
          <button
            className={"shortcut-field" + (recording ? " recording" : "")}
            onClick={() => (recording ? stop() : start())}
          >
            {recording ? "キーを押す" : bindings ? label(bindings.new, MAC) : "…"}
          </button>
          <button onClick={() => save(undefined, "既定に戻しました")} disabled={recording}>
            既定に戻す
          </button>
        </div>
      </div>
      <h1>起動</h1>
      <label className="settings-row">
        <span>ログイン時に起動</span>
        <input
          type="checkbox"
          checked={autostart ?? false}
          disabled={autostart === null || recording}
          onChange={(e) => change(autostart, e.target.checked, setAutostart, (v) => settings.setAutostart(v!))}
        />
      </label>
      <div className="settings-row">
        <span>起動時の入力モード</span>
        <div className="segmented settings-control by-length">
          {START_INPUT_MODES.map(({ key, title }) => (
            <button
              key={key}
              className={startInputMode === key ? "selected" : ""}
              disabled={startInputMode === null || recording}
              onClick={() => change(startInputMode, key, setStartInputMode, (v) => settings.setStartInputMode(v!))}
            >
              {title}
            </button>
          ))}
        </div>
      </div>
      <h1>貼り付けモード</h1>
      <label className="settings-row">
        <span>クリップボードにも残す</span>
        <input
          type="checkbox"
          checked={keepPasted ?? false}
          disabled={keepPasted === null || recording}
          onChange={(e) => change(keepPasted, e.target.checked, setKeepPasted, (v) => settings.setKeepPastedInClipboard(v!))}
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
              disabled={historySize === null || recording}
              onClick={() => change(historySize, size, setHistorySize, (v) => inputHistory.setSize(v!))}
            >
              {`${size}件`}
            </button>
          ))}
        </div>
      </div>
      <div className="settings-row">
        <span>保存した入力</span>
        <button onClick={clearHistory} disabled={recording}>
          リセット
        </button>
      </div>
      <h1>学習</h1>
      <div className="settings-row">
        <span>{confirmingReset ? "すべての学習を消しますか？" : "変換の学習"}</span>
        {confirmingReset ? (
          <div className="settings-confirm">
            <button onClick={() => setConfirmingReset(false)} disabled={recording}>
              やめる
            </button>
            <button onClick={resetLearning} disabled={recording}>
              消す
            </button>
          </div>
        ) : (
          <button onClick={() => setConfirmingReset(true)} disabled={recording}>
            リセット
          </button>
        )}
      </div>
      <h1>見た目</h1>
      <div className="settings-row">
        <span>配色</span>
        <div className="segmented settings-control by-length">
          {THEMES.map(({ key, title }) => (
            <button
              key={key}
              className={theme === key ? "selected" : ""}
              disabled={theme === null || recording}
              onClick={() => change(theme, key, setTheme, (v) => settings.setTheme(v!))}
            >
              {title}
            </button>
          ))}
        </div>
      </div>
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
              disabled={!appearance || recording}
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
          disabled={recording}
        >
          元に戻す
        </button>
      </div>
      <p className={"settings-message" + (message?.error ? " error" : "")}>{message?.text ?? ""}</p>
    </div>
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
            disabled={recording}
          >
            {title}
          </button>
        ))}
      </div>
      {tab === "dictionary" ? (
        <UserDictionarySettings />
      ) : tab === "typing" ? (
        <TypingStatsSettings disabled={recording} />
      ) : (
        general
      )}
    </div>
  );
}
