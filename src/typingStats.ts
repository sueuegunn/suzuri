// 打鍵の記録の集計。オーバーレイで押したキーの回数と、打ってすぐ消して打ち直したキーの組を、閉じるまでメモリ上で数える。
// 打った文そのものは持たない。描画やエンジンの呼び出しを含まない純粋な処理だけを置く。

import { toHiragana } from "./romaji";

/** 打ち直しとして数える、一度に消す長さの上限（文字）。これより多く消したら書き直しとみなす */
export const MAX_CORRECTION_CHARS = 3;
/** 組の片側のキーの数の上限。かな 3 文字分（「っちゃ」の tcha のような綴りを含む） */
const MAX_CORRECTION_KEYS = 12;

/** 打ったときの入力モード。kana はローマ字をかなにする、alnum は打ったとおりに入れる */
export type TypingMode = "kana" | "alnum";

/** 打ってすぐ消して打ち直したキーの組。from は消したキー、to は代わりに打ったキー */
export type Correction = { from: string; to: string; mode: TypingMode; count: number };

/** Rust 側の typing_stats::Stats と同じ形 */
export type TypingStats = { keys: Record<string, number>; corrections: Correction[] };

/** 1打鍵の前後の、入力カーソルより左の読み。`text` は確定したかな、`pending` はまだかなにならないローマ字 */
export type Left = { text: string; pending: string };

/** 打鍵の種類。letter は文字を打った、backspace は前の1文字を消した、other はそれ以外（移動・確定・変換の操作など） */
export type KeyKind = "letter" | "backspace" | "other";

const chars = (s: string) => Array.from(s);
const len = (s: string) => chars(s).length;

/** 組を画面に出す形。かなモードなら「ki（き）」、英数モードならキーだけ */
export function correctionLabel(keys: string, mode: TypingMode): string {
  if (mode === "alnum") return keys;
  const kana = toHiragana(keys);
  return kana === keys ? keys : `${keys} (${kana})`;
}

/**
 * 打ち直しを見つける。打った直後の Backspace で消した分（3文字以内）のキーと、そのあと同じ位置に打ったキーを組にする。
 * 打ったキーの並びを、打つたびの左側の読みと一緒に覚えておき、消したらその読みに戻った時点まで並びを巻き戻す。
 * 「っか」の「か」を消したときのように、1つのキーが2文字にまたがるときは、残った文字の分（っ）までに戻す。
 * - ローマ字の途中だけを消したなら、消したキーの数だけ打ったところで組にする
 * - かなを消したなら、打ちかけのローマ字がなくなり、消した数以上のかなになったところで組にする
 * 文字を打つ以外の操作をはさんだら、組にせず捨てる。入力モードを変えたときも捨てる。同じキーを打ち直したら数えない
 */
export class CorrectionTracker {
  /** 文字を打つ以外の操作のあとに打ったキー（消した分は除く） */
  private typed = "";
  /** 打つたびの、typed の長さとそのときの左側。先頭は打ち始める前 */
  private marks: { at: number; left: Left }[] = [];
  /** 直前の打鍵が文字を打ったものか */
  private lastLetter = false;
  /**
   * 打ち直しの途中の状態。typed は消し始める前の並び、left はそのときの左側、
   * at は消して戻った一番手前の位置（typed の長さ）、base はそのときの確定したかな、mode は入力モード
   */
  private run: { typed: string; left: Left; at: number; base: string; mode: TypingMode } | null = null;
  private counts = new Map<string, Correction>();

  /** 1打鍵の前後を見る。key は文字を打ったときの、打ったキー */
  observe(kind: KeyKind, before: Left, after: Left, key = "", mode: TypingMode = "kana") {
    const wasLetter = this.lastLetter;
    this.lastLetter = kind === "letter";
    if (kind === "other") {
      this.restart(after);
      return;
    }
    if (this.marks.length === 0) this.restart(before);
    if (kind === "letter") {
      this.typed += key;
      this.marks.push({ at: this.typed.length, left: after });
      const run = this.run;
      if (!run) return;
      if (run.mode !== mode || !after.text.startsWith(run.base)) {
        this.run = null;
        return;
      }
      const deletedText = len(run.left.text) - len(run.base);
      const done =
        deletedText === 0
          ? this.typed.length - run.at >= run.typed.length - run.at
          : after.pending === "" && len(after.text) - len(run.base) >= deletedText;
      if (done) this.finish(run);
      return;
    }
    // Backspace
    const typedBefore = this.typed;
    if (!this.rewind(after)) {
      this.restart(after);
      return;
    }
    if (!this.run) {
      // 打った直後に消し始めたときだけ数える（動かしてから消したのは書き直し）
      if (!wasLetter) {
        this.restart(after);
        return;
      }
      this.run = { typed: typedBefore, left: before, at: this.typed.length, base: after.text, mode };
    }
    const run = this.run;
    run.at = Math.min(run.at, this.typed.length);
    if (len(after.text) < len(run.base)) run.base = after.text;
    if (len(run.left.text) - len(run.base) > MAX_CORRECTION_CHARS || run.typed.length - run.at > MAX_CORRECTION_KEYS) {
      this.restart(after);
    }
  }

  /** 消したあとの左側に戻った時点まで、打ったキーの並びを巻き戻す。戻れなければ false */
  private rewind(after: Left): boolean {
    for (let i = this.marks.length - 1; i >= 0; i--) {
      const m = this.marks[i];
      if (m.left.text !== after.text || !m.left.pending.startsWith(after.pending)) continue;
      // その時点の打ちかけのローマ字のうち、消えた分のキーも除く
      const at = m.at - (m.left.pending.length - after.pending.length);
      if (at < 0) return false;
      this.typed = this.typed.slice(0, at);
      this.marks = [...this.marks.slice(0, i).filter((x) => x.at <= at), { at, left: after }];
      return true;
    }
    return false;
  }

  private restart(left: Left) {
    this.typed = "";
    this.marks = [{ at: 0, left }];
    this.run = null;
  }

  private finish(run: NonNullable<CorrectionTracker["run"]>) {
    this.run = null;
    const from = run.typed.slice(run.at);
    const to = this.typed.slice(run.at);
    if (from === "" || to === "" || from === to || /\s/.test(from + to)) return;
    if (len(from) > MAX_CORRECTION_KEYS || len(to) > MAX_CORRECTION_KEYS) return;
    const id = `${run.mode}\t${from}\t${to}`;
    const c = this.counts.get(id);
    if (c) c.count++;
    else this.counts.set(id, { from, to, mode: run.mode, count: 1 });
  }

  /** 数えた組を取り出し、空にする */
  take(): Correction[] {
    const list = [...this.counts.values()];
    this.counts.clear();
    this.typed = "";
    this.marks = [];
    this.run = null;
    this.lastLetter = false;
    return list;
  }
}
