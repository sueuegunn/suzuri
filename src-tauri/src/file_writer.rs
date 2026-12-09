//! 閉じたときに書く小さなファイル（入力の履歴・打鍵の記録）の書き出し。
//! 専用のスレッドで書き、変換やオーバーレイを閉じる処理をファイル入出力で待たせない。

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::mpsc::{self, Sender};
use std::thread;

/// `path` に書くスレッドを立てる。溜まった依頼は最後のものだけ書く。None はファイルを消す。
/// `what` は失敗したときのメッセージに使う（「入力の履歴」など）
pub fn spawn(path: PathBuf, what: &'static str) -> Sender<Option<String>> {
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
                eprintln!("{what}を保存できません: {e}");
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
