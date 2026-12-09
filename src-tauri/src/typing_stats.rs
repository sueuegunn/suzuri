//! 打鍵の記録。オーバーレイで押したキーの回数と、打ってすぐ消して打ち直したキーの組（「ki → ku」）の回数を持つ。
//! 打った文そのものは持たない。オーバーレイを閉じるたびに画面側がその回の分を渡し、ここで足して専用のスレッドで保存する。

use std::collections::BTreeMap;
use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;
use std::sync::mpsc::Sender;

use serde::{Deserialize, Serialize};

use crate::file_writer;

/// 覚えておく打ち直しの組の数の上限。超えたら回数の少ないものから捨てる
const MAX_CORRECTIONS: usize = 1000;
/// 組の片側のキーの数の上限。画面側はかな3文字分までしか送らないが、壊れたファイルや細工に備えて切る
const MAX_SIDE_CHARS: usize = 12;
/// 保存の形式。打ち直しの組を、かな同士からキー同士と入力モードに変えたときに 2 にした。
/// 違う形式の打ち直しは読み捨てる（キーの回数は残す）
const FORMAT: u32 = 2;

/// 打ったときの入力モード
#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum TypingMode {
    /// ローマ字をかなにする
    Kana,
    /// 打ったとおりに入れる
    Alnum,
}
/// キーの名前（KeyboardEvent.code）の長さの上限
const MAX_KEY_CHARS: usize = 32;

/// 打ってすぐ消して打ち直したキーの組と、その回数
#[derive(Clone, PartialEq, Eq, Debug, Serialize, Deserialize)]
pub struct Correction {
    /// 消したキー
    pub from: String,
    /// 代わりに打ったキー
    pub to: String,
    pub mode: TypingMode,
    pub count: u64,
}

/// 保存する中身と、画面側から1回分として受け取る中身（同じ形）
#[derive(Clone, Default, PartialEq, Debug, Serialize, Deserialize)]
#[serde(default)]
pub struct Stats {
    /// 保存の形式（`FORMAT`）。画面側から受け取るときは使わない
    pub format: u32,
    /// キー（KeyboardEvent.code）ごとの押した回数
    pub keys: BTreeMap<String, u64>,
    pub corrections: Vec<Correction>,
}

fn valid_side(s: &str) -> bool {
    !s.is_empty() && s.chars().count() <= MAX_SIDE_CHARS
}

impl Stats {
    /// `delta` を足す。おかしな値（長すぎる名前、空の組、同じ組）は捨てる
    fn add(&mut self, delta: Stats) -> bool {
        let mut changed = false;
        for (key, n) in delta.keys {
            if n == 0 || key.is_empty() || key.chars().count() > MAX_KEY_CHARS {
                continue;
            }
            let count = self.keys.entry(key).or_default();
            *count = count.saturating_add(n);
            changed = true;
        }
        for c in delta.corrections {
            if c.count == 0 || !valid_side(&c.from) || !valid_side(&c.to) || c.from == c.to {
                continue;
            }
            match self.corrections.iter_mut().find(|x| x.from == c.from && x.to == c.to && x.mode == c.mode) {
                Some(x) => x.count = x.count.saturating_add(c.count),
                None => self.corrections.push(c),
            }
            changed = true;
        }
        if changed {
            // 多い順に並べておく。同じ回数なら組の文字の順
            self.corrections
                .sort_by(|a, b| b.count.cmp(&a.count).then_with(|| (&a.from, &a.to).cmp(&(&b.from, &b.to))));
            self.corrections.truncate(MAX_CORRECTIONS);
        }
        changed
    }

    fn is_empty(&self) -> bool {
        self.keys.is_empty() && self.corrections.is_empty()
    }
}

pub struct TypingStats {
    stats: Mutex<Stats>,
    writer: Sender<Option<String>>,
}

impl TypingStats {
    /// ファイルがない・壊れているときは空から始める。読んだ値も足すときと同じ検査を通す
    pub fn load(path: PathBuf) -> Self {
        let mut stats = Stats {
            format: FORMAT,
            ..Stats::default()
        };
        if let Some(loaded) = fs::read_to_string(&path).ok().and_then(|text| parse(&text)) {
            stats.add(loaded);
        }
        TypingStats {
            stats: Mutex::new(stats),
            writer: file_writer::spawn(path, "キー統計"),
        }
    }

    pub fn get(&self) -> Stats {
        self.stats.lock().unwrap().clone()
    }

    /// オーバーレイを1回閉じた分を足して保存する。足したら true
    pub fn add(&self, delta: Stats) -> bool {
        let mut stats = self.stats.lock().unwrap();
        let changed = stats.add(delta);
        if changed {
            self.save(&stats);
        }
        changed
    }

    pub fn clear(&self) {
        let mut stats = self.stats.lock().unwrap();
        stats.keys.clear();
        stats.corrections.clear();
        self.save(&stats);
    }

    /// 空になったらファイルごと消す
    fn save(&self, stats: &Stats) {
        let text = (!stats.is_empty()).then(|| serde_json::to_string(stats).unwrap_or_default());
        let _ = self.writer.send(text);
    }
}

/// 保存したファイルを読む。形式が古ければ打ち直しを捨て、キーの回数だけを使う
fn parse(text: &str) -> Option<Stats> {
    let value: serde_json::Value = serde_json::from_str(text).ok()?;
    let format = value.get("format").and_then(|f| f.as_u64()).unwrap_or(0);
    if format == u64::from(FORMAT) {
        return serde_json::from_value(value).ok();
    }
    let keys = serde_json::from_value(value.get("keys")?.clone()).ok()?;
    Some(Stats {
        keys,
        ..Stats::default()
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn correction(from: &str, to: &str, count: u64) -> Correction {
        Correction {
            from: from.into(),
            to: to.into(),
            mode: TypingMode::Kana,
            count,
        }
    }

    fn delta(keys: &[(&str, u64)], corrections: Vec<Correction>) -> Stats {
        Stats {
            format: 0,
            keys: keys.iter().map(|&(k, n)| (k.to_string(), n)).collect(),
            corrections,
        }
    }

    #[test]
    fn adds_key_counts_and_corrections() {
        let mut s = Stats::default();
        s.add(delta(&[("KeyA", 3), ("Backspace", 1)], vec![correction("j", "z", 1)]));
        let alnum = Correction {
            mode: TypingMode::Alnum,
            ..correction("j", "z", 1)
        };
        s.add(delta(&[("KeyA", 2)], vec![correction("ki", "ku", 1), correction("j", "z", 2), alnum.clone()]));
        assert_eq!(s.keys["KeyA"], 5);
        assert_eq!(s.keys["Backspace"], 1);
        // 多い順に並ぶ。入力モードが違えば別の組
        assert_eq!(s.corrections, vec![correction("j", "z", 3), alnum, correction("ki", "ku", 1)]);
    }

    #[test]
    fn drops_invalid_entries() {
        let mut s = Stats::default();
        let changed = s.add(delta(
            &[("", 1), ("KeyA", 0), (&"x".repeat(40), 1)],
            vec![
                correction("", "a", 1),
                correction("a", "a", 1),
                correction("a", "b", 0),
                correction(&"a".repeat(13), "b", 1),
            ],
        ));
        assert!(!changed);
        assert!(s.is_empty());
    }

    #[test]
    fn keeps_most_frequent_corrections_within_limit() {
        let mut s = Stats::default();
        let many = (0..MAX_CORRECTIONS + 10).map(|i| correction("a", &format!("b{i}"), 1)).collect();
        s.add(delta(&[], many));
        s.add(delta(&[], vec![correction("x", "y", 5)]));
        assert_eq!(s.corrections.len(), MAX_CORRECTIONS);
        assert_eq!(s.corrections[0], correction("x", "y", 5));
    }

    #[test]
    fn drops_corrections_of_old_format_but_keeps_key_counts() {
        let old = r#"{"keys":{"KeyA":3},"corrections":[{"from":"か","to":"き","count":2}]}"#;
        let s = parse(old).unwrap();
        assert_eq!(s.keys["KeyA"], 3);
        assert!(s.corrections.is_empty());
        let current = r#"{"format":2,"keys":{"KeyA":3},"corrections":[{"from":"ki","to":"ku","mode":"kana","count":2}]}"#;
        assert_eq!(parse(current).unwrap().corrections, vec![correction("ki", "ku", 2)]);
    }
}
