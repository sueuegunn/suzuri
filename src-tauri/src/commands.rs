//! フロントエンドから呼ぶコマンド

use std::sync::Mutex;
use std::sync::atomic::{AtomicU64, Ordering};
use std::thread;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use suzuri_engine::topic::TopicSegment;
use suzuri_engine::context::ContextHistory;
use suzuri_engine::history::UserHistory;
use suzuri_engine::learned::LearnedWords;
use suzuri_engine::{CommitSegment, Conversion, UserPos, UserWord, WordTimes};
use tauri::{AppHandle, Emitter, State};
use tauri_plugin_autostart::ManagerExt;
use tauri_plugin_clipboard_manager::ClipboardExt;

use crate::settings::{Appearance, InputHistorySize, KeyboardLayout, StartInputMode, Theme};
use crate::typing_stats::Stats;
use crate::shortcuts::Bindings;
use crate::{AppState, input_history, overlay, platform};

/// フォーカスを呼び出し元に戻してから貼り付けのキーを送るまでの待ち時間。
/// 戻りきる前に送ると、貼り付けが空振りするアプリがある
const PASTE_DELAY: Duration = Duration::from_millis(100);

/// 貼り付けのキーを送ってから、クリップボードを元に戻すまでの待ち時間。
/// 貼り付け先のアプリがクリップボードを読み終える前に戻すと、元の中身が貼られてしまう。
/// 0.5秒では、1秒ほど固まったアプリに元の中身が貼られることがあった
const RESTORE_DELAY: Duration = Duration::from_millis(1500);
/// RESTORE_DELAY のあとも貼り付け先が固まっていたら、応答するまでさらに待つ時間の上限
const RESTORE_RESPONSE_TIMEOUT: Duration = Duration::from_millis(1200);
/// 固まっていた貼り付け先が応答してから、たまっていた貼り付けのキーを処理し終えるまでの待ち時間
const RESTORE_GRACE: Duration = Duration::from_millis(300);

/// 貼り付けたあと、まだ元に戻していないクリップボード
struct PendingRestore {
    id: u64,
    pasted: String,
    /// 貼り付ける前の中身。文字でなければ（空・画像など）None
    previous: Option<String>,
}

static PENDING_RESTORE: Mutex<Option<PendingRestore>> = Mutex::new(None);
static NEXT_RESTORE_ID: AtomicU64 = AtomicU64::new(0);

/// 同じ文字か。Windows は改行を CRLF にして返すことがあるので、改行をそろえて比べる
fn same_text(a: &str, b: &str) -> bool {
    a.replace("\r\n", "\n") == b.replace("\r\n", "\n")
}

/// 貼り付ける前の中身。前の貼り付けを戻し終えていなければ、いま入っているのは前に貼った文なので、その前の中身を返す
fn original_clipboard(current: Option<String>, pending: Option<PendingRestore>) -> Option<String> {
    match (current, pending) {
        (Some(current), Some(p)) if same_text(&current, &p.pasted) => p.previous,
        (current, _) => current,
    }
}

/// しばらく待ってから、クリップボードを貼り付ける前の中身に戻す（None なら空にする）。
/// 待つ間にほかのものがコピーされていたら、そちらを残す。次の文が確定されたら、戻すのはそちらに任せる
fn restore_clipboard_later(app: AppHandle, caller: platform::Caller, pasted: String, previous: Option<String>) {
    let id = NEXT_RESTORE_ID.fetch_add(1, Ordering::Relaxed);
    *PENDING_RESTORE.lock().unwrap() = Some(PendingRestore { id, pasted, previous });
    thread::spawn(move || {
        thread::sleep(RESTORE_DELAY);
        if platform::wait_while_busy(caller, RESTORE_RESPONSE_TIMEOUT) {
            thread::sleep(RESTORE_GRACE);
        }
        let main = app.clone();
        let done = app.run_on_main_thread(move || {
            let Some(p) = PENDING_RESTORE.lock().unwrap().take_if(|p| p.id == id) else {
                return;
            };
            let clipboard = main.clipboard();
            if !same_text(&clipboard.read_text().unwrap_or_default(), &p.pasted) {
                return;
            }
            let restored = match p.previous {
                Some(text) => clipboard.write_text(text),
                None => clipboard.clear(),
            };
            if let Err(e) = restored {
                eprintln!("クリップボードを元に戻せません: {e}");
            }
        });
        if let Err(e) = done {
            eprintln!("クリップボードを元に戻せません: {e}");
        }
    });
}

#[derive(Serialize)]
pub struct SegmentDto {
    start: usize,
    end: usize,
    reading: String,
    candidates: Vec<String>,
}

fn to_dto(c: Conversion) -> Vec<SegmentDto> {
    c.segments
        .into_iter()
        .map(|s| SegmentDto {
            start: s.start,
            end: s.end,
            reading: s.reading,
            candidates: s.candidates,
        })
        .collect()
}

/// 話題で選び直す文節（画面とのやりとり用）
#[derive(Deserialize)]
pub struct TopicSegmentDto {
    reading: String,
    surface: String,
    candidates: Vec<String>,
    keep: bool,
}

/// 文全体の話題に合う候補を選ぶ。文節ごとに、変えるなら選んだ候補、変えないなら None
#[tauri::command(async)]
pub fn choose_by_topic(state: State<'_, AppState>, segments: Vec<TopicSegmentDto>) -> Vec<Option<String>> {
    let segments: Vec<TopicSegment> = segments
        .into_iter()
        .map(|s| TopicSegment {
            reading: s.reading,
            surface: s.surface,
            candidates: s.candidates,
            keep: s.keep,
        })
        .collect();
    let user = state.user.lock().unwrap();
    state.engine.choose_by_topic(&segments, &user)
}

/// 続きの候補（画面とのやりとり用）
#[derive(Serialize)]
pub struct SuggestionDto {
    matched: usize,
    reading: String,
    surface: String,
}

/// 打っている語の続きを1つ探す。`starts` は語が始まりうる位置（最後の文節とその1つ前の文節の先頭）。なければ None
#[tauri::command(async)]
pub fn suggest(state: State<'_, AppState>, reading: String, starts: Vec<usize>) -> Option<SuggestionDto> {
    let user = state.user.lock().unwrap();
    state.engine.suggest(&reading, &starts, &user).map(|s| SuggestionDto {
        matched: s.matched,
        reading: s.reading,
        surface: s.surface,
    })
}

#[tauri::command(async)]
pub fn convert(state: State<'_, AppState>, reading: String) -> Vec<SegmentDto> {
    let user = state.user.lock().unwrap();
    to_dto(state.engine.convert(&reading, &user))
}

#[tauri::command(async)]
pub fn convert_with_boundaries(
    state: State<'_, AppState>,
    reading: String,
    boundaries: Vec<usize>,
) -> Vec<SegmentDto> {
    let user = state.user.lock().unwrap();
    to_dto(state.engine.convert_with_boundaries(&reading, &boundaries, &user))
}

#[tauri::command(async)]
pub fn resegment(
    state: State<'_, AppState>,
    reading: String,
    boundaries: Vec<usize>,
    start: usize,
    end: usize,
    caret: usize,
    floor: usize,
) -> Vec<SegmentDto> {
    let user = state.user.lock().unwrap();
    to_dto(state.engine.resegment(&reading, &boundaries, start..end, caret, floor, &user))
}

/// `ranges` のそれぞれの内側だけ自動で区切り直す（右ドラッグで選んだ範囲を1文節にしたとき）
#[tauri::command(async)]
pub fn resegment_ranges(
    state: State<'_, AppState>,
    reading: String,
    boundaries: Vec<usize>,
    ranges: Vec<(usize, usize)>,
) -> Vec<SegmentDto> {
    let user = state.user.lock().unwrap();
    let ranges: Vec<_> = ranges.into_iter().map(|(start, end)| start..end).collect();
    to_dto(state.engine.resegment_ranges(&reading, &boundaries, &ranges, &user))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CommittedDto {
    reading: String,
    surface: String,
    was_first: bool,
    /// 手で置いたピンに接するか（区切りの学習の対象）
    #[serde(default)]
    manual: bool,
}

/// 変換結果をクリップボードに入れて閉じ、選んだ候補を学習する。
/// `paste` なら呼び出し元のウィンドウにフォーカスを戻して貼り付ける。
/// 貼り付けたあとは、設定で残すことにしていなければ、クリップボードを元の中身に戻す。
/// 貼り付けのキーを送れなかったときは、手で貼れるようクリップボードに残す
#[tauri::command]
pub fn commit(
    app: AppHandle,
    state: State<'_, AppState>,
    text: String,
    segments: Vec<CommittedDto>,
    paste: bool,
) -> Result<(), String> {
    // 戻すときのために、書く前の中身を覚えておく。文字でなければ（空・画像など）None で、戻すときは空にする
    // 前の貼り付けの戻しは取り消し、必要ならこの貼り付けのあとにまとめて戻す
    let pending = PENDING_RESTORE.lock().unwrap().take();
    let restore = (paste && !state.settings.get().keep_pasted_in_clipboard)
        .then(|| (text.clone(), original_clipboard(app.clipboard().read_text().ok(), pending)));
    let written = app.clipboard().write_text(text).map_err(|e| e.to_string());
    // 呼び出し元のウィンドウが閉じられていたら、貼り付けはせずクリップボードに入れるだけにする
    let caller = state
        .caller
        .lock()
        .unwrap()
        .take()
        .filter(|&c| paste && written.is_ok() && platform::return_focus(&app, c));
    overlay::hide(&app);
    if let Some(caller) = caller {
        let main = app.clone();
        // 待つのは別スレッドで行い、メインスレッドを止めない
        thread::spawn(move || {
            thread::sleep(PASTE_DELAY);
            // キーの送信はメインスレッドで行う。macOS では、キーボード配列から「v」のキーを調べる
            // 入力ソースの API がメインスレッド以外から呼ばれると、アプリが強制終了する
            let app = main.clone();
            let sent = main.run_on_main_thread(move || {
                // 待っている間に前面が別のウィンドウに変わっていたら送らない
                if !platform::is_foreground(caller) {
                    return;
                }
                match platform::send_paste() {
                    Ok(()) => {
                        if let Some((pasted, previous)) = restore {
                            restore_clipboard_later(app, caller, pasted, previous);
                        }
                    }
                    Err(e) => eprintln!("貼り付けのキーを送れません: {e}"),
                }
            });
            if let Err(e) = sent {
                eprintln!("貼り付けのキーを送れません: {e}");
            }
        });
    }
    written?;
    if !segments.is_empty() {
        let committed: Vec<CommitSegment> = segments
            .into_iter()
            .map(|s| CommitSegment {
                reading: s.reading,
                surface: s.surface,
                was_first: s.was_first,
                manual: s.manual,
            })
            .collect();
        state.engine.commit(&mut state.user.lock().unwrap(), &committed);
        state.saver.request_history();
    }
    Ok(())
}

/// ユーザー辞書の語（画面とのやりとり用）
#[derive(Serialize, Deserialize)]
pub struct UserWordDto {
    reading: String,
    surface: String,
    /// "noun"・"person"・"place"・"organization"
    pos: String,
    /// 作成日時と最終編集日時（1970年からのミリ秒）。画面の並べ替えに使う。画面から送るときは要らない
    #[serde(default)]
    created: u64,
    #[serde(default)]
    updated: u64,
}

impl UserWordDto {
    fn new(w: &UserWord, times: WordTimes) -> Self {
        UserWordDto {
            reading: w.reading.clone(),
            surface: w.surface.clone(),
            pos: w.pos.name().to_owned(),
            created: times.created,
            updated: times.updated,
        }
    }
}

fn user_words(dictionary: &suzuri_engine::UserDictionary) -> Vec<UserWordDto> {
    dictionary
        .words()
        .iter()
        .zip(dictionary.times())
        .map(|(w, &t)| UserWordDto::new(w, t))
        .collect()
}

fn parse_pos(pos: &str) -> Result<UserPos, String> {
    UserPos::from_name(pos).ok_or_else(|| format!("品詞が違います: {pos}"))
}

/// 登録した順に返す
#[tauri::command]
pub fn list_user_words(state: State<'_, AppState>) -> Vec<UserWordDto> {
    user_words(&state.user.lock().unwrap().dictionary)
}

/// 語を登録し、登録後の一覧を返す。読みや表記が正しくなければ、画面に出す理由を返す
#[tauri::command]
pub fn add_user_word(app: AppHandle, state: State<'_, AppState>, word: UserWordDto) -> Result<Vec<UserWordDto>, String> {
    let pos = parse_pos(&word.pos)?;
    let mut user = state.user.lock().unwrap();
    user.dictionary
        .add(&word.reading, &word.surface, pos)
        .map_err(|e| e.to_string())?;
    state.saver.request_dictionary();
    // 開いている設定画面の一覧を読み直させる
    let _ = app.emit("user-dictionary", ());
    Ok(user_words(&user.dictionary))
}

/// オーバーレイの候補の行の文節（いくつかをつないだものでもよい）を、名詞としてユーザー辞書に登録する。
/// 末尾の助詞・助動詞は除く（「スズリで」は「スズリ」）。登録した語を返し、取り消すときに remove_user_word へ渡す
#[tauri::command]
pub fn register_segment(app: AppHandle, state: State<'_, AppState>, reading: String, surface: String) -> Result<UserWordDto, String> {
    let mut user = state.user.lock().unwrap();
    let (reading, surface) = state.engine.content_word(&reading, &surface, &user);
    let word = user
        .dictionary
        .add(&reading, &surface, UserPos::Noun)
        .map_err(|e| e.to_string())?;
    state.saver.request_dictionary();
    // 開いている設定画面の一覧を読み直させる
    let _ = app.emit("user-dictionary", ());
    // 登録した語は一覧の末尾にある
    let times = user.dictionary.times().last().copied().unwrap_or_default();
    Ok(UserWordDto::new(&word, times))
}

/// 登録した語 `old` を `word` に書き換え、書き換えたあとの一覧を返す。正しくなければ、画面に出す理由を返す
#[tauri::command]
pub fn update_user_word(
    app: AppHandle,
    state: State<'_, AppState>,
    old: UserWordDto,
    word: UserWordDto,
) -> Result<Vec<UserWordDto>, String> {
    let target = UserWord {
        reading: old.reading,
        surface: old.surface,
        pos: parse_pos(&old.pos)?,
    };
    let pos = parse_pos(&word.pos)?;
    let mut user = state.user.lock().unwrap();
    user.dictionary
        .replace(&target, &word.reading, &word.surface, pos)
        .map_err(|e| e.to_string())?;
    state.saver.request_dictionary();
    // 開いている設定画面の一覧を読み直させる
    let _ = app.emit("user-dictionary", ());
    Ok(user_words(&user.dictionary))
}

/// 語を消し、消したあとの一覧を返す
#[tauri::command]
pub fn remove_user_word(app: AppHandle, state: State<'_, AppState>, word: UserWordDto) -> Result<Vec<UserWordDto>, String> {
    let target = UserWord {
        reading: word.reading,
        surface: word.surface,
        pos: parse_pos(&word.pos)?,
    };
    let mut user = state.user.lock().unwrap();
    if user.dictionary.remove(&target) {
        state.saver.request_dictionary();
        // 開いている設定画面の一覧を読み直させる
        let _ = app.emit("user-dictionary", ());
    }
    Ok(user_words(&user.dictionary))
}

/// 閉じる。return_focus なら呼び出し元にフォーカスを戻す。
/// macOS はウィンドウを隠すだけではスズリが前面に残り、元のアプリに戻らないことがある
#[tauri::command]
pub fn cancel(app: AppHandle, state: State<'_, AppState>, return_focus: bool) {
    // 戻すのは貼り付けと同じく、オーバーレイがまだ前面にあるうちに行う
    if let Some(caller) = state.caller.lock().unwrap().take().filter(|_| return_focus) {
        platform::return_focus(&app, caller);
    }
    overlay::hide(&app);
}

#[tauri::command]
pub fn get_shortcuts(state: State<'_, AppState>) -> Bindings {
    state.shortcuts.bindings()
}

/// ショートカットを変えて保存する。`bindings` を省くと既定に戻す
#[tauri::command]
pub fn set_shortcuts(app: AppHandle, state: State<'_, AppState>, bindings: Option<Bindings>) -> Result<Bindings, String> {
    let bindings = state.shortcuts.set(&app, bindings.unwrap_or_default())?;
    state.settings.update(|f| f.shortcuts = bindings.clone())?;
    Ok(bindings)
}

#[tauri::command]
pub fn get_theme(state: State<'_, AppState>) -> Theme {
    state.settings.get().theme
}

/// 配色を変えて保存し、ウィンドウの枠と各ウィンドウの画面に反映する
#[tauri::command]
pub fn set_theme(app: AppHandle, state: State<'_, AppState>, theme: Theme) -> Result<(), String> {
    state.settings.update(|f| f.theme = theme)?;
    app.set_theme(theme.to_tauri());
    let _ = app.emit("theme", theme);
    Ok(())
}

#[tauri::command]
pub fn get_start_input_mode(state: State<'_, AppState>) -> StartInputMode {
    state.settings.get().start_input_mode
}

#[tauri::command]
pub fn set_start_input_mode(state: State<'_, AppState>, mode: StartInputMode) -> Result<(), String> {
    state.settings.update(|f| f.start_input_mode = mode)
}

/// ログイン時に起動するよう OS に登録されているか。settings.json には持たず、実際の登録を見る
#[tauri::command]
pub fn get_autostart(app: AppHandle) -> bool {
    app.autolaunch().is_enabled().unwrap_or(false)
}

#[tauri::command]
pub fn set_autostart(app: AppHandle, enabled: bool) -> Result<(), String> {
    let launcher = app.autolaunch();
    let result = if enabled { launcher.enable() } else { launcher.disable() };
    result.map_err(|e| format!("ログイン時の起動を切り替えられません: {e}"))
}

/// 学習をすべて消す。ユーザー辞書は学習ではないので消さない
#[tauri::command]
pub fn reset_learning(state: State<'_, AppState>) {
    {
        let mut user = state.user.lock().unwrap();
        user.history = UserHistory::default();
        user.learned = LearnedWords::default();
        user.context = ContextHistory::default();
    }
    state.saver.request_history();
}

#[tauri::command]
pub fn get_appearance(state: State<'_, AppState>) -> Appearance {
    state.settings.get().appearance
}

/// 文字の大きさと背景の不透明度を変えて保存し、オーバーレイに知らせる。範囲外の値は範囲に収める
#[tauri::command]
pub fn set_appearance(app: AppHandle, state: State<'_, AppState>, appearance: Appearance) -> Result<Appearance, String> {
    let appearance = appearance.clamped();
    state.settings.update(|f| f.appearance = appearance)?;
    let _ = app.emit("appearance", appearance);
    Ok(appearance)
}

#[tauri::command]
pub fn get_keep_pasted_in_clipboard(state: State<'_, AppState>) -> bool {
    state.settings.get().keep_pasted_in_clipboard
}

#[tauri::command]
pub fn set_keep_pasted_in_clipboard(state: State<'_, AppState>, keep: bool) -> Result<(), String> {
    state.settings.update(|f| f.keep_pasted_in_clipboard = keep)
}

/// 覚えたオーバーレイの位置と大きさを忘れる。次に開くときは既定の大きさで、マウスのあるモニターの中央に出す
#[tauri::command]
pub fn reset_window_geometry(state: State<'_, AppState>) -> Result<(), String> {
    state.settings.update(|f| {
        f.window_positions.clear();
        f.window_size = None;
    })
}

/// 入力の履歴（新しい順）。中身は画面側の入力中の状態
#[tauri::command]
pub fn list_input_history(state: State<'_, AppState>) -> Vec<serde_json::Value> {
    state.input_history.list()
}

/// 閉じたときの入力中の状態を履歴に足す。空なら足さない。保存は別のスレッドで行う
#[tauri::command]
pub fn push_input_history(state: State<'_, AppState>, entry: serde_json::Value) {
    let size = state.settings.get().input_history_size.0;
    state.input_history.push(entry, size);
}

/// 入力の履歴をすべて消す。オーバーレイが覚えている前回も忘れさせる
#[tauri::command]
pub fn clear_input_history(app: AppHandle, state: State<'_, AppState>) {
    state.input_history.clear();
    let _ = app.emit("input-history-cleared", ());
}

#[tauri::command]
pub fn get_input_history_size(state: State<'_, AppState>) -> usize {
    state.settings.get().input_history_size.0
}

/// 入力の履歴の保持件数を変える。減らしたら超える分を捨てる
#[tauri::command]
pub fn set_input_history_size(state: State<'_, AppState>, size: usize) -> Result<(), String> {
    if !input_history::SIZES.contains(&size) {
        return Err(format!("{size} 件は選べません"));
    }
    state.settings.update(|f| f.input_history_size = InputHistorySize(size))?;
    state.input_history.resize(size);
    Ok(())
}

#[tauri::command]
pub fn get_typing_stats(state: State<'_, AppState>) -> Stats {
    state.typing_stats.get()
}

/// オーバーレイを1回閉じた分の打鍵の記録を足す。集めない設定なら捨てる。
/// 足したら、開いている設定画面に "typing-stats" イベントで知らせる
#[tauri::command]
pub fn add_typing_stats(app: AppHandle, state: State<'_, AppState>, stats: Stats) {
    if state.settings.get().collect_typing_stats && state.typing_stats.add(stats) {
        let _ = app.emit("typing-stats", ());
    }
}

#[tauri::command]
pub fn clear_typing_stats(app: AppHandle, state: State<'_, AppState>) {
    state.typing_stats.clear();
    let _ = app.emit("typing-stats", ());
}

#[tauri::command]
pub fn get_collect_typing_stats(state: State<'_, AppState>) -> bool {
    state.settings.get().collect_typing_stats
}

#[tauri::command]
pub fn set_collect_typing_stats(state: State<'_, AppState>, collect: bool) -> Result<(), String> {
    state.settings.update(|f| f.collect_typing_stats = collect)
}

#[tauri::command]
pub fn get_keyboard_layout(state: State<'_, AppState>) -> KeyboardLayout {
    state.settings.get().keyboard_layout
}

#[tauri::command]
pub fn set_keyboard_layout(state: State<'_, AppState>, layout: KeyboardLayout) -> Result<(), String> {
    state.settings.update(|f| f.keyboard_layout = layout)
}

#[tauri::command]
pub fn get_custom_keyboards(state: State<'_, AppState>) -> Vec<serde_json::Value> {
    state.settings.get().custom_keyboards
}

/// 登録したキーボードをまるごと置き換える
#[tauri::command]
pub fn set_custom_keyboards(state: State<'_, AppState>, keyboards: Vec<serde_json::Value>) -> Result<(), String> {
    state.settings.update(|f| f.custom_keyboards = keyboards)
}

/// クリップボードの文字（オーバーレイに貼り付けるとき）。文字でなければ空
#[tauri::command]
pub fn read_clipboard(app: AppHandle) -> String {
    app.clipboard().read_text().unwrap_or_default()
}

/// オーバーレイを今いるモニターの中央に戻す（掴みどころのダブルクリック）
#[tauri::command]
pub fn center_overlay(app: AppHandle) {
    overlay::center(&app);
}

/// 設定画面でキーを記録する間、ショートカットの登録を外す
#[tauri::command]
pub fn suspend_shortcuts(app: AppHandle, state: State<'_, AppState>) {
    state.shortcuts.suspend(&app);
}

#[tauri::command]
pub fn resume_shortcuts(app: AppHandle, state: State<'_, AppState>) {
    state.shortcuts.resume(&app);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_the_original_clipboard_across_quick_pastes() {
        let pending = || {
            Some(PendingRestore {
                id: 0,
                pasted: "一つ目\nの文".into(),
                previous: Some("元の中身".into()),
            })
        };
        let text = |s: &str| Some(s.to_owned());
        // 戻す前に次を確定したら、前に貼った文ではなく最初の中身を引き継ぐ
        assert_eq!(original_clipboard(text("一つ目\r\nの文"), pending()), text("元の中身"));
        // 待っている間にほかのものがコピーされたら、そちらを戻す
        assert_eq!(original_clipboard(text("コピーしたもの"), pending()), text("コピーしたもの"));
        assert_eq!(original_clipboard(None, pending()), None);
        assert_eq!(original_clipboard(text("元の中身"), None), text("元の中身"));
    }
}
