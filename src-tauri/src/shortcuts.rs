//! 呼び出しのショートカットの登録。
//! 組み合わせは settings.json に保存し（`settings` モジュール）、変えたらその場で登録し直す。

use std::str::FromStr;
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use tauri::AppHandle;
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Modifiers, Shortcut};

/// 既定は Alt（macOS は Option）+J。J は標準のメニューでほぼ使われず、ホームポジションで押せるため
const DEFAULT_NEW: &str = "Alt+KeyJ";

/// ショートカットの組み合わせ。文字列は「修飾キー+…+キーのコード」（例: `Alt+Shift+KeyJ`）
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Bindings {
    /// 新しく入力する
    /// 以前の `previous`（前回の状態を直す）は読まずに捨てる
    pub new: String,
}

impl Default for Bindings {
    fn default() -> Self {
        Bindings {
            new: DEFAULT_NEW.into(),
        }
    }
}

impl Bindings {
    /// 登録できる形か
    pub fn is_valid(&self) -> bool {
        parse(&self.new).is_ok()
    }
}

pub struct Shortcuts {
    bindings: Mutex<Bindings>,
    /// 設定画面でキーを記録している間は登録を外し、押したキーが設定画面に届くようにする
    suspended: Mutex<bool>,
}

fn parse(accelerator: &str) -> Result<Shortcut, String> {
    let shortcut = Shortcut::from_str(accelerator).map_err(|_| format!("{accelerator} は使えないキーです"))?;
    // Shift だけでは、普段の打鍵（大文字や記号）を奪ってしまう
    if !shortcut.mods.intersects(Modifiers::CONTROL | Modifiers::ALT | Modifiers::SUPER) {
        return Err("Ctrl・Alt・Cmd（Windows キー）のどれかと組み合わせてください".into());
    }
    Ok(shortcut)
}

impl Shortcuts {
    pub fn new(bindings: Bindings) -> Self {
        Shortcuts {
            bindings: Mutex::new(bindings),
            suspended: Mutex::new(false),
        }
    }

    pub fn bindings(&self) -> Bindings {
        self.bindings.lock().unwrap().clone()
    }

    /// 今の設定を登録する
    pub fn register(&self, app: &AppHandle) -> Result<(), String> {
        let shortcut = parse(&self.bindings().new)?;
        app.global_shortcut().register(shortcut).map_err(|e| format!("{shortcut}: {e}"))
    }

    pub fn suspend(&self, app: &AppHandle) {
        *self.suspended.lock().unwrap() = true;
        let _ = app.global_shortcut().unregister_all();
    }

    pub fn resume(&self, app: &AppHandle) {
        let mut suspended = self.suspended.lock().unwrap();
        if *suspended {
            *suspended = false;
            if let Err(e) = self.register(app) {
                eprintln!("ショートカットを登録できません: {e}");
            }
        }
    }

    /// 組み合わせを変える。ほかのアプリが使っているなどで登録できなければ、元に戻してエラーを返す
    pub fn set(&self, app: &AppHandle, next: Bindings) -> Result<Bindings, String> {
        let shortcut = parse(&next.new)?;
        let global = app.global_shortcut();
        let _ = global.unregister_all();
        let failed = global.register(shortcut).is_err();
        let _ = global.unregister_all();
        if failed {
            if !*self.suspended.lock().unwrap() {
                let _ = self.register(app);
            }
            return Err("この組み合わせは、ほかのアプリか OS が使っているため登録できません".into());
        }
        *self.bindings.lock().unwrap() = next.clone();
        if !*self.suspended.lock().unwrap() {
            let _ = self.register(app);
        }
        Ok(next)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tauri_plugin_global_shortcut::Code;

    #[test]
    fn parses_accelerators_from_the_settings_screen() {
        assert_eq!(parse(DEFAULT_NEW).unwrap(), Shortcut::new(Some(Modifiers::ALT), Code::KeyJ));
        assert_eq!(
            parse("Ctrl+Shift+Semicolon").unwrap(),
            Shortcut::new(Some(Modifiers::CONTROL | Modifiers::SHIFT), Code::Semicolon)
        );
        assert_eq!(parse("Super+Digit1").unwrap(), Shortcut::new(Some(Modifiers::SUPER), Code::Digit1));
    }

    #[test]
    fn rejects_shortcuts_without_ctrl_alt_or_cmd() {
        assert!(parse("Shift+KeyJ").is_err());
        assert!(parse("KeyJ").is_err());
        assert!(parse("Alt+NoSuchKey").is_err());
    }
}
