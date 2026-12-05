//! 入力の履歴（閉じたときの入力中の状態）の保持と保存。
//! 中身は画面側の状態（ひらがな・文節・選んだ候補・ピン）をそのまま JSON で持ち、Rust では読みだけを見る。
//! 保存は閉じたときに専用のスレッドで行い、変換の処理をファイル入出力で待たせない。

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::sync::mpsc::{self, Sender};
use std::thread;

use serde_json::Value;

/// 設定で選べる保持件数。0 なら何も保存しない
pub const SIZES: [usize; 3] = [0, 5, 10];
pub const DEFAULT_SIZE: usize = 10;

/// 新しい順の履歴。`size` 件まで持つ
#[derive(Default)]
struct Entries {
    items: Vec<Value>,
}

/// 状態の読み（ひらがな）。読みがない・空なら None
fn kana(entry: &Value) -> Option<&str> {
    entry.get("kana")?.as_str().filter(|k| !k.is_empty())
}

impl Entries {
    /// 先頭に足す。同じ読みのものがあれば、古い方を除いて新しい状態を先頭にする。空の状態は足さない
    fn push(&mut self, entry: Value, size: usize) -> bool {
        let Some(new) = kana(&entry).map(str::to_owned) else {
            return false;
        };
        self.items.retain(|e| kana(e) != Some(new.as_str()));
        self.items.insert(0, entry);
        self.items.truncate(size);
        true
    }
}

pub struct InputHistory {
    entries: Mutex<Entries>,
    writer: Sender<Option<String>>,
}

impl InputHistory {
    /// ファイルがない・壊れているときは空から始める。`size` 件を超える分は捨てる
    pub fn load(path: PathBuf, size: usize) -> Self {
        let mut items: Vec<Value> = fs::read_to_string(&path)
            .ok()
            .and_then(|text| serde_json::from_str(&text).ok())
            .unwrap_or_default();
        items.retain(|e| kana(e).is_some());
        items.truncate(size);
        InputHistory {
            entries: Mutex::new(Entries { items }),
            writer: spawn_writer(path),
        }
    }

    /// 新しい順の一覧
    pub fn list(&self) -> Vec<Value> {
        self.entries.lock().unwrap().items.clone()
    }

    /// 閉じたときの状態を足して保存する
    pub fn push(&self, entry: Value, size: usize) {
        let mut entries = self.entries.lock().unwrap();
        if entries.push(entry, size) {
            self.save(&entries);
        }
    }

    /// 保持件数を変えたとき、超える分を捨てる
    pub fn resize(&self, size: usize) {
        let mut entries = self.entries.lock().unwrap();
        if entries.items.len() > size {
            entries.items.truncate(size);
            self.save(&entries);
        }
    }

    pub fn clear(&self) {
        let mut entries = self.entries.lock().unwrap();
        entries.items.clear();
        self.save(&entries);
    }

    /// 空になったらファイルごと消す
    fn save(&self, entries: &Entries) {
        let text = (!entries.items.is_empty()).then(|| serde_json::to_string(&entries.items).unwrap_or_default());
        let _ = self.writer.send(text);
    }
}

/// 書き出しのスレッド。溜まった依頼は最後のものだけ書く。None はファイルを消す
fn spawn_writer(path: PathBuf) -> Sender<Option<String>> {
    let (tx, rx) = mpsc::channel::<Option<String>>();
    thread::spawn(move || {
        while let Ok(first) = rx.recv() {
            let last = rx.try_iter().last().unwrap_or(first);
            let result = match last {
                Some(text) => write(&path, &text),
                None => match fs::remove_file(&path) {
                    Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e),
                    _ => Ok(()),
                },
            };
            if let Err(e) = result {
                eprintln!("入力の履歴を保存できません: {e}");
            }
        }
    });
    tx
}

/// 一時ファイルに書いてから置き換え、途中で落ちても元のファイルを壊さない
fn write(path: &Path, text: &str) -> std::io::Result<()> {
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir)?;
    }
    let tmp = path.with_extension("json.tmp");
    fs::write(&tmp, text)?;
    fs::rename(&tmp, path)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn kanas(e: &Entries) -> Vec<&str> {
        e.items.iter().filter_map(kana).collect()
    }

    #[test]
    fn keeps_newest_first_without_duplicates() {
        let mut e = Entries::default();
        for k in ["あ", "い", "う"] {
            assert!(e.push(json!({ "kana": k }), 5));
        }
        // 同じ読みは古い方を除いて先頭に移し、新しい状態（選んだ候補など）を残す
        e.push(json!({ "kana": "あ", "caret": 1 }), 5);
        assert_eq!(kanas(&e), ["あ", "う", "い"]);
        assert_eq!(e.items[0]["caret"], 1);
    }

    #[test]
    fn skips_empty_and_truncates_to_size() {
        let mut e = Entries::default();
        assert!(!e.push(json!({ "kana": "" }), 5));
        assert!(!e.push(json!({}), 5));
        for k in ["あ", "い", "う", "え", "お", "か"] {
            e.push(json!({ "kana": k }), 5);
        }
        assert_eq!(kanas(&e), ["か", "お", "え", "う", "い"]);
        // 0 件なら何も持たない
        e.push(json!({ "kana": "き" }), 0);
        assert!(e.items.is_empty());
    }
}
