// リリースビルドでコンソールウィンドウを出さない
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod commands;
mod file_writer;
mod input_history;
mod overlay;
mod platform;
mod settings;
mod shortcuts;
mod typing_stats;
mod user_store;

use std::sync::{Arc, Mutex};

use suzuri_engine::dict::Dictionary;
use suzuri_engine::topic::TopicVectors;
use suzuri_engine::{Engine, UserData};
use tauri::{Emitter, Manager};
use tauri::menu::{Menu, MenuItem};
use tauri::path::BaseDirectory;
use tauri::tray::TrayIconBuilder;
use tauri_plugin_autostart::MacosLauncher;

pub struct AppState {
    pub engine: Engine,
    /// 学習とユーザー辞書。変換のたびにエンジンへ渡す
    pub user: Arc<Mutex<UserData>>,
    pub saver: user_store::Saver,
    /// ショートカットで呼び出す前に前面にあったウィンドウ（貼り付けの戻り先）
    pub caller: Mutex<Option<platform::Caller>>,
    /// ショートカットで呼び出したとき、呼び出し元の IME が日本語入力だったか。オーバーレイの入力モードの初期値
    pub ime_japanese: Mutex<Option<bool>>,
    pub settings: settings::Settings,
    /// オーバーレイを表示したときに置いた位置と大きさ
    pub placement: Mutex<Option<overlay::Placement>>,
    pub shortcuts: shortcuts::Shortcuts,
    /// 閉じたときの入力中の状態。新しい順に、設定の件数まで持つ
    pub input_history: input_history::InputHistory,
    /// 打鍵の記録。設定で集めることにしたときだけ足す
    pub typing_stats: typing_stats::TypingStats,
}

const SETTINGS_LABEL: &str = "settings";
/// 設定ウィンドウを開く。開いていれば前に出す。必要なときだけ作り、閉じたら破棄する
fn open_settings(app: &tauri::AppHandle) {
    platform::before_show(app);
    if let Some(window) = app.get_webview_window(SETTINGS_LABEL) {
        let _ = window.show();
        let _ = window.set_focus();
        return;
    }
    let window = tauri::WebviewWindowBuilder::new(app, SETTINGS_LABEL, tauri::WebviewUrl::App("index.html#settings".into()))
        .title(format!("Suzuriの設定 (v{})", app.package_info().version))
        .inner_size(480.0, 720.0 + platform::SETTINGS_TITLE_BAR)
        .resizable(false)
        .center();
    match platform::settings_title_bar(window).build() {
        Ok(window) => {
            let _ = window.set_focus();
        }
        Err(e) => eprintln!("設定ウィンドウを開けません: {e}"),
    }
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_clipboard_manager::init())
        // ログイン時の起動。Windows はレジストリの Run、macOS は LaunchAgent に登録する
        .plugin(tauri_plugin_autostart::init(MacosLauncher::LaunchAgent, None))
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(overlay::on_shortcut)
                .build(),
        )
        .setup(|app| {
            platform::setup(app);
            if let Some(overlay) = app.get_webview_window(overlay::LABEL) {
                platform::prepare_overlay(&overlay);
                platform::forward_lang_keys(&overlay);
            }

            let dict_path = app.path().resolve("suzuri.dict", BaseDirectory::Resource)?;
            let dict = Dictionary::open(&dict_path).map_err(|e| {
                format!(
                    "{e}（{}）。先に `cargo run -p suzuri-dictgen --release` で辞書を作ってください",
                    dict_path.display()
                )
            })?;
            let mut engine = Engine::new(dict);
            // 単語ベクトルは候補を選び直すためだけに使うので、読めなくても変換は続ける
            match TopicVectors::open(&app.path().resolve("suzuri.topic", BaseDirectory::Resource)?) {
                Ok(vectors) => engine = engine.with_topic(vectors),
                Err(e) => eprintln!("{e}。話題による候補の選び直しは行いません"),
            }
            let data_dir = app.path().app_data_dir()?;
            let paths = user_store::Paths {
                history: data_dir.join("history.tsv"),
                learned: data_dir.join("learned_words.tsv"),
                context: data_dir.join("context_history.tsv"),
                dictionary: data_dir.join("user_dictionary.tsv"),
            };
            let user = Arc::new(Mutex::new(user_store::load(&paths)));
            let saver = user_store::spawn(paths, user.clone());
            let settings = settings::Settings::load(data_dir.join("settings.json"));
            let shortcuts = shortcuts::Shortcuts::new(settings.get().shortcuts);
            let typing_stats = typing_stats::TypingStats::load(data_dir.join("typing_stats.json"));
            let input_history =
                input_history::InputHistory::load(data_dir.join("input_history.json"), settings.get().input_history_size.0);
            app.manage(AppState {
                engine,
                user,
                saver,
                caller: Mutex::new(None),
                ime_japanese: Mutex::new(None),
                settings,
                placement: Mutex::new(None),
                shortcuts,
                input_history,
                typing_stats,
            });

            let theme = app.state::<AppState>().settings.get().theme;
            app.handle().set_theme(theme.to_tauri());

            if let Err(e) = app.state::<AppState>().shortcuts.register(app.handle()) {
                eprintln!("ショートカットを登録できません: {e}");
            }

            let open = MenuItem::with_id(app, "open", "開く", true, None::<&str>)?;
            let settings = MenuItem::with_id(app, "settings", "設定", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "終了", true, None::<&str>)?;
            TrayIconBuilder::new()
                .icon(app.default_window_icon().cloned().ok_or("アイコンがありません")?)
                .tooltip("Suzuri")
                .menu(&Menu::with_items(app, &[&open, &settings, &quit])?)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "open" => {
                        // トレイから開いたときは戻り先がないので、貼り付けはしない
                        let state = app.state::<AppState>();
                        *state.caller.lock().unwrap() = None;
                        *state.ime_japanese.lock().unwrap() = None;
                        overlay::show(app);
                    }
                    "settings" => open_settings(app),
                    "quit" => app.exit(0),
                    _ => {}
                })
                .build(app)?;
            Ok(())
        })
        .on_window_event(|window, event| match event {
            // オーバーレイは Alt+F4 などで閉じられても、隠すだけにして使い回す。Esc と同じく画面側で
            // パネルを消してから隠させる（そのまま隠すと、次に出したときに前の内容が一瞬見える）
            tauri::WindowEvent::CloseRequested { api, .. } if window.label() != SETTINGS_LABEL => {
                api.prevent_close();
                let _ = window.emit("close-requested", ());
            }
            // キーの記録中に設定ウィンドウを閉じても、ショートカットが外れたままにならないようにする
            tauri::WindowEvent::Destroyed if window.label() == SETTINGS_LABEL => {
                let app = window.app_handle();
                app.state::<AppState>().shortcuts.resume(app);
            }
            _ => {}
        })
        .invoke_handler(tauri::generate_handler![
            commands::convert,
            commands::convert_with_boundaries,
            commands::resegment,
            commands::choose_by_topic,
            commands::resegment_ranges,
            commands::commit,
            commands::cancel,
            commands::get_shortcuts,
            commands::set_shortcuts,
            commands::suspend_shortcuts,
            commands::resume_shortcuts,
            commands::get_theme,
            commands::set_theme,
            commands::get_start_input_mode,
            commands::set_start_input_mode,
            commands::get_autostart,
            commands::set_autostart,
            commands::reset_learning,
            commands::get_appearance,
            commands::set_appearance,
            commands::reset_window_geometry,
            commands::get_keep_pasted_in_clipboard,
            commands::set_keep_pasted_in_clipboard,
            commands::list_user_words,
            commands::add_user_word,
            commands::update_user_word,
            commands::remove_user_word,
            commands::register_segment,
            commands::center_overlay,
            commands::suggest,
            commands::read_clipboard,
            commands::list_input_history,
            commands::push_input_history,
            commands::clear_input_history,
            commands::get_input_history_size,
            commands::set_input_history_size,
            commands::get_typing_stats,
            commands::add_typing_stats,
            commands::clear_typing_stats,
            commands::get_collect_typing_stats,
            commands::set_collect_typing_stats,
            commands::get_keyboard_layout,
            commands::set_keyboard_layout,
            commands::get_custom_keyboards,
            commands::set_custom_keyboards,
        ])
        .run(tauri::generate_context!())
        .expect("Suzuri を起動できません");
}
