// Rust 側のコマンドの呼び出し口

import { invoke } from "@tauri-apps/api/core";
import type { EngineSegment, Session } from "./session";
import type { Bindings } from "./shortcut";
import type { TypingStats } from "./typingStats";

/** 画面の配色。system は OS の設定に合わせる */
export type Theme = "system" | "light" | "dark";

/** 呼び出したときの入力モード。matchIme は呼び出し元の OS の IME に合わせる。名前は Rust 側の StartInputMode と合わせる */
export type StartInputMode = "kana" | "alnum" | "matchIme";

/** オーバーレイの見た目。どちらも百分率 */
export type Appearance = { textScale: number; opacity: number };

/** 確定した文節。manual は手で置いたピンに接するか（区切りの学習の対象） */
export type Committed = { reading: string; surface: string; wasFirst: boolean; manual: boolean };

/** ユーザー辞書の品詞。名前は Rust 側の UserPos と合わせる */
export type UserPos = "noun" | "person" | "place" | "organization";

/** created と updated は作成日時と最終編集日時（1970年からのミリ秒）。Rust から受け取るときだけ入っている */
export type UserWord = { reading: string; surface: string; pos: UserPos; created?: number; updated?: number };

/** 打っている語の続きの候補。読みの末尾の matched 文字が、語の読み reading の先頭と一致した */
export type Suggestion = { matched: number; reading: string; surface: string };

/** ユーザー辞書の読み書き。追加と削除は、変えたあとの一覧（登録した順）を返す */
export const userDictionary = {
  list: () => invoke<UserWord[]>("list_user_words"),
  /** 読みや表記が正しくなければ、画面に出す理由で失敗する */
  add: (word: UserWord) => invoke<UserWord[]>("add_user_word", { word }),
  /** old を word に書き換える。正しくなければ、画面に出す理由で失敗する */
  update: (old: UserWord, word: UserWord) => invoke<UserWord[]>("update_user_word", { old, word }),
  remove: (word: UserWord) => invoke<UserWord[]>("remove_user_word", { word }),
  /** オーバーレイの候補の行の文節を名詞として登録する。末尾の助詞は除く。登録した語を返す */
  registerSegment: (reading: string, surface: string) => invoke<UserWord>("register_segment", { reading, surface }),
};

/** 話題で選び直す文節。keep は手がかりにだけ使い、選び直さない */
export type TopicSegment = { reading: string; surface: string; candidates: string[]; keep: boolean };

export const engine = {
  convert: (reading: string) => invoke<EngineSegment[]>("convert", { reading }),
  /** 打っている語の続きを1つ探す。starts は語が始まりうる位置（最後の文節とその1つ前の文節の先頭） */
  suggest: (reading: string, starts: number[]) => invoke<Suggestion | null>("suggest", { reading, starts }),
  convertWithBoundaries: (reading: string, boundaries: number[]) =>
    invoke<EngineSegment[]>("convert_with_boundaries", { reading, boundaries }),
  /** [start, end) の内側だけ自動で区切り直す。caret は直したあとの入力カーソルの位置、floor は区切り直してよい一番前の位置 */
  resegment: (reading: string, boundaries: number[], start: number, end: number, caret: number, floor: number) =>
    invoke<EngineSegment[]>("resegment", { reading, boundaries, start, end, caret, floor }),
  /** ranges のそれぞれ [start, end) の内側だけ自動で区切り直す */
  resegmentRanges: (reading: string, boundaries: number[], ranges: [number, number][]) =>
    invoke<EngineSegment[]>("resegment_ranges", { reading, boundaries, ranges }),
  /** 文全体の話題に合う候補を選ぶ。文節ごとに、変えるなら候補の表記、変えないなら null */
  chooseByTopic: (segments: TopicSegment[]) => invoke<(string | null)[]>("choose_by_topic", { segments }),
  commit: (text: string, segments: Committed[], paste: boolean) =>
    invoke<void>("commit", { text, segments, paste }),
  /** 閉じる。returnFocus なら呼び出し元にフォーカスを戻す（Esc のとき。枠外クリックではクリックした先に任せる） */
  cancel: (returnFocus: boolean) => invoke<void>("cancel", { returnFocus }),
  /** オーバーレイを今いるモニターの中央に戻す */
  center: () => invoke<void>("center_overlay"),
  /** クリップボードの文字。文字でなければ空 */
  readClipboard: () => invoke<string>("read_clipboard"),
};

/** 入力の履歴。閉じたときの入力中の状態を、新しい順に設定の件数まで Rust 側で保存する */
export const inputHistory = {
  /** 新しい順。中身はファイルから読んだものなので、使う前に sessionFrom で確かめる */
  list: () => invoke<unknown[]>("list_input_history"),
  /** 空の状態は足さない。同じ読みのものは古い方を除いて先頭に移す */
  push: (entry: Session) => invoke<void>("push_input_history", { entry }),
  /** すべて消す。オーバーレイに "input-history-cleared" イベントで知らせる */
  clear: () => invoke<void>("clear_input_history"),
  getSize: () => invoke<number>("get_input_history_size"),
  /** 選べる件数は INPUT_HISTORY_SIZES */
  setSize: (size: number) => invoke<void>("set_input_history_size", { size }),
};

/** キーボードの絵の並び。組み込みの並び（BuiltinLayout）か、登録したキーボードの id（"custom:" で始まる） */
export type KeyboardLayout = string;

/** 打鍵の記録。押したキーの回数と、打ってすぐ打ち直した組の回数を Rust 側で保存する */
export const typingStats = {
  get: () => invoke<TypingStats>("get_typing_stats"),
  /** オーバーレイを1回閉じた分を足す。集めない設定なら Rust 側で捨てる。足したら "typing-stats" イベントが来る */
  add: (stats: TypingStats) => invoke<void>("add_typing_stats", { stats }),
  clear: () => invoke<void>("clear_typing_stats"),
  getCollect: () => invoke<boolean>("get_collect_typing_stats"),
  setCollect: (collect: boolean) => invoke<void>("set_collect_typing_stats", { collect }),
  getLayout: () => invoke<KeyboardLayout>("get_keyboard_layout"),
  setLayout: (layout: KeyboardLayout) => invoke<void>("set_keyboard_layout", { layout }),
  /** 登録したキーボード。中身はファイルから読んだものなので、使う前に customKeyboardFrom で確かめる */
  getCustomKeyboards: () => invoke<unknown[]>("get_custom_keyboards"),
  setCustomKeyboards: (keyboards: unknown[]) => invoke<void>("set_custom_keyboards", { keyboards }),
};

/** 入力の履歴の保持件数として選べるもの。Rust 側の input_history::SIZES と合わせる */
export const INPUT_HISTORY_SIZES = [0, 5, 10];

export const settings = {
  get: () => invoke<Bindings>("get_shortcuts"),
  /** 省くと既定に戻す。登録できなければ理由の文字列で失敗する */
  set: (bindings?: Bindings) => invoke<Bindings>("set_shortcuts", { bindings: bindings ?? null }),
  suspend: () => invoke<void>("suspend_shortcuts"),
  resume: () => invoke<void>("resume_shortcuts"),
  getTheme: () => invoke<Theme>("get_theme"),
  /** 変えると各ウィンドウに "theme" イベントで知らせる */
  setTheme: (theme: Theme) => invoke<void>("set_theme", { theme }),
  getStartInputMode: () => invoke<StartInputMode>("get_start_input_mode"),
  setStartInputMode: (mode: StartInputMode) => invoke<void>("set_start_input_mode", { mode }),
  /** ログイン時に起動するか */
  getAutostart: () => invoke<boolean>("get_autostart"),
  setAutostart: (enabled: boolean) => invoke<void>("set_autostart", { enabled }),
  /** 学習をすべて消す。ユーザー辞書は残る */
  resetLearning: () => invoke<void>("reset_learning"),
  getAppearance: () => invoke<Appearance>("get_appearance"),
  /** 範囲に収めた値を返す。変えるとオーバーレイに "appearance" イベントで知らせる */
  setAppearance: (appearance: Appearance) => invoke<Appearance>("set_appearance", { appearance }),
  /** 覚えたオーバーレイの位置と大きさを忘れる */
  resetWindowGeometry: () => invoke<void>("reset_window_geometry"),
  /** 貼り付けモードで貼り付けたあとも、クリップボードに残すか */
  getKeepPastedInClipboard: () => invoke<boolean>("get_keep_pasted_in_clipboard"),
  setKeepPastedInClipboard: (keep: boolean) => invoke<void>("set_keep_pasted_in_clipboard", { keep }),
};

/** 見た目の設定を CSS の変数に反映する */
export function applyAppearance(a: Appearance) {
  const root = document.documentElement.style;
  root.setProperty("--text-scale", String(a.textScale / 100));
  root.setProperty("--bg-alpha", String(a.opacity / 100));
}
