//! ユーザー辞書。ユーザーが登録した語を、システム辞書の語と同じくラティスに足す（docs/design.md）。
//!
//! 変換中は読みで引くハッシュ表だけを見る。ファイルの読み書きは呼び出し側が変換の外で行う。

use std::collections::HashMap;
use std::fmt;
use std::time::{SystemTime, UNIX_EPOCH};

use crate::kana::katakana_to_hiragana;

/// 2 で作成日時と最終編集日時の列を足した。1 の形式も読む（日時は 0 にする）
const HEADER: &str = "suzuri-user-dictionary 2";
const HEADER_V1: &str = "suzuri-user-dictionary 1";
/// 読みの長さの上限（文字数）。ラティスを作るとき、位置ごとにこの長さまで引く
pub const MAX_READING_CHARS: usize = 32;
/// 表記の長さの上限（文字数）
pub const MAX_SURFACE_CHARS: usize = 64;

/// 登録した語に付ける品詞。数を絞り、登録する画面を簡単にする
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum UserPos {
    /// 名詞（一般）
    Noun = 0,
    /// 人名
    Person = 1,
    /// 地名
    Place = 2,
    /// 組織名
    Organization = 3,
}

impl UserPos {
    /// 辞書のバイナリに品詞IDを並べる順
    pub const ALL: [UserPos; 4] = [UserPos::Noun, UserPos::Person, UserPos::Place, UserPos::Organization];

    /// 保存と画面とのやりとりに使う名前
    pub fn name(self) -> &'static str {
        match self {
            UserPos::Noun => "noun",
            UserPos::Person => "person",
            UserPos::Place => "place",
            UserPos::Organization => "organization",
        }
    }

    pub fn from_name(name: &str) -> Option<Self> {
        UserPos::ALL.into_iter().find(|p| p.name() == name)
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct UserWord {
    /// ひらがな（と「ー」・英数字・記号・途中の半角スペース）の読み
    pub reading: String,
    pub surface: String,
    pub pos: UserPos,
}

/// 語の作成日時と最終編集日時（1970年からのミリ秒）。設定画面の並べ替えに使う。
/// 日時を持たない形式で保存した語は 0
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct WordTimes {
    pub created: u64,
    pub updated: u64,
}

/// 今の時刻（1970年からのミリ秒）
fn now_millis() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as u64)
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum UserDictError {
    /// 登録しようとした語が正しくない。画面にそのまま出す
    Invalid(String),
    /// 保存したファイルが壊れている
    Broken(String),
}

impl fmt::Display for UserDictError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            UserDictError::Invalid(msg) => write!(f, "{msg}"),
            UserDictError::Broken(msg) => write!(f, "ユーザー辞書が壊れています: {msg}"),
        }
    }
}

impl std::error::Error for UserDictError {}

#[derive(Default)]
pub struct UserDictionary {
    /// 登録した順
    words: Vec<UserWord>,
    /// words と同じ並びの、作成日時と最終編集日時
    times: Vec<WordTimes>,
    /// 読み → words の番号
    by_reading: HashMap<String, Vec<u32>>,
    /// 登録した読みのうち一番長いものの文字数。ラティスでこれより長くは引かない
    max_chars: usize,
}

impl UserDictionary {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn words(&self) -> &[UserWord] {
        &self.words
    }

    /// words と同じ並びの、作成日時と最終編集日時
    pub fn times(&self) -> &[WordTimes] {
        &self.times
    }

    pub fn word(&self, index: u32) -> &UserWord {
        &self.words[index as usize]
    }

    pub fn is_empty(&self) -> bool {
        self.words.is_empty()
    }

    /// 登録した読みのうち一番長いものの文字数
    pub fn max_chars(&self) -> usize {
        self.max_chars
    }

    /// 読みが完全に一致する語の番号。英字の大文字・小文字や記号の書き方の違いは区別しない（`fold_char`）
    pub fn lookup(&self, reading: &str) -> &[u32] {
        self.lookup_folded(&reading.chars().map(fold_char).collect::<String>())
    }

    /// `fold_char` でそろえた読みで引く。ラティスを作るときは、読み全体を一度だけそろえてこちらで引く
    pub(crate) fn lookup_folded(&self, folded: &str) -> &[u32] {
        self.by_reading.get(folded).map_or(&[], Vec::as_slice)
    }

    /// 語を登録する。読みのカタカナはひらがなにそろえる。返すのは登録した語
    pub fn add(&mut self, reading: &str, surface: &str, pos: UserPos) -> Result<UserWord, UserDictError> {
        self.add_at(reading, surface, pos, now_millis())
    }

    /// 時刻 `now`（1970年からのミリ秒）に登録したものとして語を登録する
    pub fn add_at(&mut self, reading: &str, surface: &str, pos: UserPos, now: u64) -> Result<UserWord, UserDictError> {
        let word = UserWord {
            reading: normalize_reading(reading)?,
            surface: normalize_surface(surface)?,
            pos,
        };
        if self.words.contains(&word) {
            return Err(UserDictError::Invalid("同じ語がすでに登録されています".into()));
        }
        self.words.push(word.clone());
        self.times.push(WordTimes { created: now, updated: now });
        self.reindex();
        Ok(word)
    }

    /// 語を消す。登録されていなければ false
    pub fn remove(&mut self, word: &UserWord) -> bool {
        let Some(i) = self.words.iter().position(|w| w == word) else {
            return false;
        };
        self.words.remove(i);
        self.times.remove(i);
        self.reindex();
        true
    }

    /// 登録した語 `old` を書き換える。一覧の位置（登録した順）と作成日時は保ち、最終編集日時を今にする。
    /// 返すのは書き換えた語。ほかの登録済みの語と同じになるとき、`old` が見つからないときは失敗する
    pub fn replace(&mut self, old: &UserWord, reading: &str, surface: &str, pos: UserPos) -> Result<UserWord, UserDictError> {
        self.replace_at(old, reading, surface, pos, now_millis())
    }

    /// 時刻 `now`（1970年からのミリ秒）に書き換えたものとして語を書き換える
    pub fn replace_at(
        &mut self,
        old: &UserWord,
        reading: &str,
        surface: &str,
        pos: UserPos,
        now: u64,
    ) -> Result<UserWord, UserDictError> {
        let word = UserWord {
            reading: normalize_reading(reading)?,
            surface: normalize_surface(surface)?,
            pos,
        };
        let Some(i) = self.words.iter().position(|w| w == old) else {
            return Err(UserDictError::Invalid("書き換える語が見つかりません".into()));
        };
        if self.words.iter().enumerate().any(|(j, w)| j != i && *w == word) {
            return Err(UserDictError::Invalid("同じ語がすでに登録されています".into()));
        }
        self.words[i] = word.clone();
        self.times[i].updated = now;
        self.reindex();
        Ok(word)
    }

    /// 登録や削除は設定画面から人の手で行うので、そのたびに作り直しても間に合う
    fn reindex(&mut self) {
        self.by_reading.clear();
        for (i, w) in self.words.iter().enumerate() {
            let key = w.reading.chars().map(fold_char).collect();
            self.by_reading.entry(key).or_default().push(i as u32);
        }
        self.max_chars = self.words.iter().map(|w| w.reading.chars().count()).max().unwrap_or(0);
    }

    /// 保存用のテキストにする。1行に「読み TAB 表記 TAB 品詞 TAB 作成日時 TAB 最終編集日時」（日時はミリ秒）
    pub fn serialize(&self) -> String {
        let mut out = String::from(HEADER);
        out.push('\n');
        for (w, t) in self.words.iter().zip(&self.times) {
            out.push_str(&format!(
                "{}\t{}\t{}\t{}\t{}\n",
                w.reading,
                w.surface,
                w.pos.name(),
                t.created,
                t.updated
            ));
        }
        out
    }

    pub fn deserialize(text: &str) -> Result<Self, UserDictError> {
        let mut lines = text.lines();
        let columns = match lines.next() {
            Some(HEADER) => 5,
            Some(HEADER_V1) => 3,
            _ => return Err(UserDictError::Broken("見出し行が違います".into())),
        };
        let mut dict = UserDictionary::new();
        for (i, line) in lines.enumerate() {
            let broken = |msg: &str| UserDictError::Broken(format!("{}行目{msg}", i + 2));
            let cols: Vec<&str> = line.split('\t').collect();
            if cols.len() != columns {
                return Err(broken("の形式が違います"));
            }
            let (r, s, p) = (cols[0], cols[1], cols[2]);
            let times = if columns == 5 {
                let time = |c: &str| c.parse::<u64>().map_err(|_| broken("の日時が違います"));
                WordTimes {
                    created: time(cols[3])?,
                    updated: time(cols[4])?,
                }
            } else {
                WordTimes::default()
            };
            let pos = UserPos::from_name(p).ok_or_else(|| broken("の品詞が違います"))?;
            let word = UserWord {
                reading: normalize_reading(r).map_err(|e| broken(&format!(": {e}")))?,
                surface: normalize_surface(s).map_err(|e| broken(&format!(": {e}")))?,
                pos,
            };
            // 手で書き換えて重なった行は1つにする
            if !dict.words.contains(&word) {
                dict.words.push(word);
                dict.times.push(times);
            }
        }
        dict.reindex();
        Ok(dict)
    }
}

/// 引くときに読みの1文字をそろえる。英字は小文字に、全角の英数字・記号は半角に、ローマ字入力で日本語の記号に
/// なるもの（「、。「」・ー」）はその元の半角にする。打ったモード（かな・英数）や IME の全角・半角で読みの記号が
/// 変わっても、同じ語を引けるようにするため。全角スペースも半角にする。1文字を1文字に置き換えるので、文字位置は変わらない
pub(crate) fn fold_char(c: char) -> char {
    let c = match c {
        '！'..='～' => char::from_u32(c as u32 - 0xFEE0).unwrap_or(c),
        '、' => ',',
        '。' => '.',
        '「' => '[',
        '」' => ']',
        '・' => '/',
        'ー' => '-',
        '〜' => '~',
        '\u{3000}' => ' ',
        _ => c,
    };
    c.to_ascii_lowercase()
}

/// 読みをそろえて確かめる。前後の空白を除き、カタカナをひらがなに、全角の英数字・記号・スペースを半角にする（設定画面で
/// IME が全角のまま打っても登録できるように）。打った読みに出てくる文字（ひらがな・「ー」・英数字・記号・半角スペース）だけを受け付ける
fn normalize_reading(reading: &str) -> Result<String, UserDictError> {
    let reading: String = katakana_to_hiragana(reading.trim())
        .chars()
        .map(|c| match c {
            '！'..='～' => char::from_u32(c as u32 - 0xFEE0).unwrap_or(c),
            '\u{3000}' => ' ',
            _ => c,
        })
        .collect();
    if reading.is_empty() {
        return Err(UserDictError::Invalid("読みを入れてください".into()));
    }
    if reading.chars().count() > MAX_READING_CHARS {
        return Err(UserDictError::Invalid(format!("読みは {MAX_READING_CHARS} 文字までです")));
    }
    // 記号は、文字（漢字・カタカナなど）でも空白・制御文字でもないもの
    let symbol = |c: char| !c.is_alphanumeric() && !c.is_control() && !c.is_whitespace();
    let ok = |c: char| matches!(c, 'ぁ'..='ゖ' | 'ー') || c.is_ascii_alphanumeric() || c == ' ' || symbol(c);
    if !reading.chars().all(ok) {
        return Err(UserDictError::Invalid("読みはひらがな・英数字・記号で入れてください".into()));
    }
    Ok(reading)
}

fn normalize_surface(surface: &str) -> Result<String, UserDictError> {
    let surface = surface.trim();
    if surface.is_empty() {
        return Err(UserDictError::Invalid("表記を入れてください".into()));
    }
    if surface.chars().count() > MAX_SURFACE_CHARS {
        return Err(UserDictError::Invalid(format!("表記は {MAX_SURFACE_CHARS} 文字までです")));
    }
    if surface.chars().any(char::is_control) {
        return Err(UserDictError::Invalid("表記に改行やタブは入れられません".into()));
    }
    Ok(surface.to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn adds_and_looks_up_by_reading() {
        let mut d = UserDictionary::new();
        let w = d.add("すずり", "スズリ", UserPos::Noun).unwrap();
        d.add("すずり", "硯", UserPos::Noun).unwrap();
        assert_eq!(d.lookup("すずり").len(), 2);
        assert!(d.lookup("すず").is_empty());
        assert_eq!(d.max_chars(), 3);
        assert!(d.remove(&w));
        assert_eq!(d.lookup("すずり").len(), 1);
        assert!(!d.remove(&w));
    }

    #[test]
    fn normalizes_and_rejects_readings() {
        let mut d = UserDictionary::new();
        // カタカナの読みはひらがなにそろえる
        assert_eq!(d.add(" スズリ ", "スズリ", UserPos::Organization).unwrap().reading, "すずり");
        assert!(d.add("すずり", "スズリ", UserPos::Organization).is_err());
        assert!(d.add("", "空", UserPos::Noun).is_err());
        assert!(d.add("漢字", "漢字", UserPos::Noun).is_err());
        assert!(d.add("よみ", "", UserPos::Noun).is_err());
        assert!(d.add("よみ", "改\n行", UserPos::Noun).is_err());
        assert!(d.add("npm", "npm", UserPos::Noun).is_ok());
    }

    #[test]
    fn accepts_alphanumeric_readings() {
        let mut d = UserDictionary::new();
        // 全角は半角にそろえ、大文字・小文字は区別せずに引く
        assert_eq!(d.add("ｎｐｍ", "npm", UserPos::Noun).unwrap().reading, "npm");
        assert_eq!(d.lookup("NPM").len(), 1);
        assert_eq!(d.lookup("npm").len(), 1);
        assert_eq!(d.add("Tしゃつ", "Tシャツ", UserPos::Noun).unwrap().reading, "Tしゃつ");
        assert_eq!(d.lookup("tしゃつ").len(), 1);
        assert_eq!(d.add("mp３", "MP3", UserPos::Noun).unwrap().reading, "mp3");
    }

    #[test]
    fn accepts_symbol_readings() {
        let mut d = UserDictionary::new();
        // 全角の記号は半角にそろえて登録する
        assert_eq!(d.add("ｃ＋＋", "C++", UserPos::Noun).unwrap().reading, "c++");
        assert_eq!(d.lookup("C++").len(), 1);
        // かなモードで打った「、。「」・ー？！～」でも、英数モードの半角でも引く
        d.add("[えすえふ]", "『SF』", UserPos::Noun).unwrap();
        assert_eq!(d.lookup("「えすえふ」").len(), 1);
        d.add("よし!", "ヨシ！", UserPos::Noun).unwrap();
        assert_eq!(d.lookup("よし！").len(), 1);
        d.add("★ほし", "★星", UserPos::Noun).unwrap();
        assert_eq!(d.lookup("★ほし").len(), 1);
        // 長音と「-」も同じに引く
        assert_eq!(d.add("らーめん", "ラーメン", UserPos::Noun).unwrap().reading, "らーめん");
        assert_eq!(d.lookup("ら-めん").len(), 1);
        // 途中のスペースは受け付け、全角は半角にそろえる。タブや改行は受け付けない
        assert_eq!(d.add(" てすと　けーす ", "テスト ケース", UserPos::Noun).unwrap().reading, "てすと けーす");
        assert_eq!(d.lookup("てすと けーす").len(), 1);
        assert_eq!(d.lookup("てすと　けーす").len(), 1);
        let restored = UserDictionary::deserialize(&d.serialize()).unwrap();
        assert_eq!(restored.words(), d.words());
        assert!(d.add("　", "空白", UserPos::Noun).is_err());
        assert!(d.add("よ\nみ", "読み", UserPos::Noun).is_err());
        assert!(d.add("よ	み", "読み", UserPos::Noun).is_err());
    }

    #[test]
    fn replaces_in_place() {
        let mut d = UserDictionary::new();
        let a = d.add("すずり", "スズリ", UserPos::Noun).unwrap();
        let b = d.add("たなか", "田中", UserPos::Person).unwrap();
        // 位置を保ち、読みの表も引き直す
        let a2 = d.replace(&a, "スズリン", "スズリン", UserPos::Organization).unwrap();
        assert_eq!(a2.reading, "すずりん");
        assert_eq!(d.words()[0], a2);
        assert!(d.lookup("すずり").is_empty());
        assert_eq!(d.lookup("すずりん").len(), 1);
        assert_eq!(d.max_chars(), 4);
        // 変えないまま保存してもよい
        assert!(d.replace(&b, "たなか", "田中", UserPos::Person).is_ok());
        // ほかの語と重なる・元の語がない・読みが正しくないときは変えない
        assert!(d.replace(&b, "すずりん", "スズリン", UserPos::Organization).is_err());
        assert!(d.replace(&a, "すずり", "硯", UserPos::Noun).is_err());
        assert!(d.replace(&a2, "漢字", "漢字", UserPos::Noun).is_err());
        assert_eq!(d.words(), &[a2, b]);
    }

    #[test]
    fn roundtrips_through_text() {
        let mut d = UserDictionary::new();
        d.add("すずり", "スズリ", UserPos::Organization).unwrap();
        d.add("たなか", "田中", UserPos::Person).unwrap();
        let restored = UserDictionary::deserialize(&d.serialize()).unwrap();
        assert_eq!(restored.words(), d.words());
        assert_eq!(restored.times(), d.times());
        assert_eq!(restored.lookup("たなか").len(), 1);
    }

    #[test]
    fn keeps_created_and_updated_times() {
        let mut d = UserDictionary::new();
        let a = d.add_at("すずり", "スズリ", UserPos::Noun, 100).unwrap();
        d.add_at("たなか", "田中", UserPos::Person, 200).unwrap();
        // 書き換えると最終編集日時だけが変わる
        d.replace_at(&a, "すずり", "硯", UserPos::Noun, 300).unwrap();
        assert_eq!(
            d.times(),
            &[
                WordTimes { created: 100, updated: 300 },
                WordTimes { created: 200, updated: 200 }
            ]
        );
        // 消すと日時も一緒に消える
        let b = d.words()[1].clone();
        assert!(d.remove(&b));
        assert_eq!(d.times().len(), 1);
    }

    #[test]
    fn reads_version_1_without_times() {
        let d = UserDictionary::deserialize("suzuri-user-dictionary 1\nすずり\tスズリ\tnoun\n").unwrap();
        assert_eq!(d.words().len(), 1);
        assert_eq!(d.times(), &[WordTimes::default()]);
        // 書き出すときは日時の列を持つ形式にする
        assert!(d.serialize().starts_with("suzuri-user-dictionary 2\nすずり\tスズリ\tnoun\t0\t0\n"));
    }

    #[test]
    fn rejects_broken_text() {
        assert!(UserDictionary::deserialize("").is_err());
        assert!(UserDictionary::deserialize("suzuri-user-dictionary 1\nすずり\tスズリ\n").is_err());
        assert!(UserDictionary::deserialize("suzuri-user-dictionary 1\nすずり\tスズリ\tverb\n").is_err());
        assert!(UserDictionary::deserialize("suzuri-user-dictionary 2\nすずり\tスズリ\tnoun\n").is_err());
        assert!(UserDictionary::deserialize("suzuri-user-dictionary 2\nすずり\tスズリ\tnoun\tx\t1\n").is_err());
    }
}
