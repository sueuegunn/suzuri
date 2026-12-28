//! 文全体の話題に合う同音語を選ぶ（docs/design.md の「話題による候補の選び直し」）。
//!
//! 語の意味の近さを表す単語ベクトル（chiVe を縮めたもの。suzuri-dictgen が作る）を使い、文に出てくるほかの語を
//! 平均したものに近い同音語を選ぶ。区切りは変えず、差がはっきりしているときだけ変える。
//! 打鍵ごとではなく、文が終わるか文節がいくつか増えるたびに一度だけ呼ばれる。

use std::fs::File;
use std::path::Path;

use crate::{Engine, UserData};

const MAGIC: &[u8; 8] = b"SZRTPC01";
const HEADER_SIZE: usize = 16;
/// 手がかりにする語がこれより少なければ、話題を決めない。
/// 短いうちに判断すると誤って変えやすい（例文では、2 と 3 で誤り 1、4 で誤り 0、5 では正しく直す数が大きく減る）
const MIN_CONTEXT_WORDS: usize = 4;
/// 今の候補より、話題との近さ（余弦）がこれだけ大きい語だけに変える
const MARGIN: f32 = 0.25;
/// 今の候補が前に自分で選んで覚えたものなら、さらにこれだけ大きいことを求める
const LEARNED_MARGIN: f32 = 0.15;
/// 辞書のコストが今の候補より 1000 大きいごとに、さらに求める差。めったに使わない語に変えにくくする
const COST_MARGIN: f32 = 0.03;

#[derive(Debug)]
pub struct TopicError(String);

impl std::fmt::Display for TopicError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "単語ベクトルを読めません: {}", self.0)
    }
}

impl std::error::Error for TopicError {}

enum Storage {
    Owned(Vec<u8>),
    Mapped(memmap2::Mmap),
}

/// 単語ベクトル。語は UTF-8 の並び順。
/// 形式: MAGIC、語数、次元（u32）、語の終わりの位置（u32 × 語数）、重み（f32 × 語数）、ベクトル（i8 × 次元 × 語数）、語の並び
pub struct TopicVectors {
    storage: Storage,
    count: usize,
    dims: usize,
}

impl TopicVectors {
    pub fn from_bytes(bytes: Vec<u8>) -> Result<Self, TopicError> {
        Self::parse(Storage::Owned(bytes))
    }

    /// ファイルをメモリマップで開く
    pub fn open(path: &Path) -> Result<Self, TopicError> {
        let error = |e: std::io::Error| TopicError(e.to_string());
        let file = File::open(path).map_err(error)?;
        // SAFETY: アプリの同梱リソースで、開いている間に書き換えられない前提
        let map = unsafe { memmap2::Mmap::map(&file) }.map_err(error)?;
        Self::parse(Storage::Mapped(map))
    }

    /// 語・重み（ありふれた語ほど小さい）・長さ1のベクトルから、保存する形を作る
    pub fn build(mut words: Vec<(String, f32, Vec<f32>)>) -> Vec<u8> {
        words.sort_by(|a, b| a.0.cmp(&b.0));
        words.dedup_by(|a, b| a.0 == b.0);
        let dims = words.first().map_or(0, |w| w.2.len());
        let mut out = MAGIC.to_vec();
        out.extend((words.len() as u32).to_le_bytes());
        out.extend((dims as u32).to_le_bytes());
        let mut end = 0u32;
        for (w, _, _) in &words {
            end += w.len() as u32;
            out.extend(end.to_le_bytes());
        }
        for (_, weight, _) in &words {
            out.extend(weight.to_le_bytes());
        }
        for (_, _, v) in &words {
            assert_eq!(v.len(), dims);
            out.extend(v.iter().map(|x| (x * 127.0).round().clamp(-127.0, 127.0) as i8 as u8));
        }
        for (w, _, _) in &words {
            out.extend(w.as_bytes());
        }
        out
    }

    fn parse(storage: Storage) -> Result<Self, TopicError> {
        let mut v = TopicVectors { storage, count: 0, dims: 0 };
        let data = v.bytes();
        if data.len() < HEADER_SIZE || &data[..8] != MAGIC {
            return Err(TopicError("形式が違います".into()));
        }
        let (count, dims) = (v.u32_at(8), v.u32_at(12));
        let fixed = count
            .checked_mul(8)
            .and_then(|x| x.checked_add(count.checked_mul(dims)?))
            .and_then(|x| x.checked_add(HEADER_SIZE))
            .filter(|&x| x <= data.len())
            .ok_or_else(|| TopicError("大きさが合いません".into()))?;
        // 語の位置が順に並び、ちょうど末尾で終わることを確かめる。読み込み後は範囲外アクセスが起きない
        let mut end = 0;
        for i in 0..count {
            let next = v.u32_at(HEADER_SIZE + i * 4);
            if next < end {
                return Err(TopicError("語の位置が不正です".into()));
            }
            end = next;
        }
        if fixed + end != data.len() {
            return Err(TopicError("語の領域の大きさが合いません".into()));
        }
        (v.count, v.dims) = (count, dims);
        Ok(v)
    }

    fn bytes(&self) -> &[u8] {
        match &self.storage {
            Storage::Owned(v) => v,
            Storage::Mapped(m) => m,
        }
    }

    fn u32_at(&self, o: usize) -> usize {
        u32::from_le_bytes(self.bytes()[o..o + 4].try_into().unwrap()) as usize
    }

    fn word(&self, i: usize) -> &[u8] {
        let base = HEADER_SIZE + self.count * (8 + self.dims);
        let start = if i == 0 { 0 } else { self.u32_at(HEADER_SIZE + (i - 1) * 4) };
        &self.bytes()[base + start..base + self.u32_at(HEADER_SIZE + i * 4)]
    }

    fn find(&self, word: &str) -> Option<usize> {
        let (mut lo, mut hi) = (0, self.count);
        while lo < hi {
            let mid = (lo + hi) / 2;
            match self.word(mid).cmp(word.as_bytes()) {
                std::cmp::Ordering::Less => lo = mid + 1,
                std::cmp::Ordering::Greater => hi = mid,
                std::cmp::Ordering::Equal => return Some(mid),
            }
        }
        None
    }

    fn weight(&self, i: usize) -> f32 {
        let o = HEADER_SIZE + self.count * 4 + i * 4;
        f32::from_le_bytes(self.bytes()[o..o + 4].try_into().unwrap())
    }

    fn vector(&self, i: usize) -> impl Iterator<Item = f32> + '_ {
        let o = HEADER_SIZE + self.count * 8 + i * self.dims;
        self.bytes()[o..o + self.dims].iter().map(|&b| b as i8 as f32)
    }

    /// 語 `i` と話題のベクトルの近さ（余弦）
    fn similarity(&self, i: usize, topic: &[f32]) -> f32 {
        let (mut dot, mut a, mut b) = (0.0, 0.0, 0.0);
        for (x, &y) in self.vector(i).zip(topic) {
            dot += x * y;
            a += x * x;
            b += y * y;
        }
        if a == 0.0 || b == 0.0 { 0.0 } else { dot / (a * b).sqrt() }
    }
}

/// 話題で選び直す文節1つ分
#[derive(Debug, Clone)]
pub struct TopicSegment {
    pub reading: String,
    /// 今の候補の表記
    pub surface: String,
    pub candidates: Vec<String>,
    /// 話題を決める手がかりにだけ使い、選び直さない（自分で選んだ文節や、打っている途中の文節）
    pub keep: bool,
}

/// 文節の自立語
struct Content {
    reading: String,
    surface: String,
    vector: Option<usize>,
}

impl Engine {
    /// 文全体の話題に合う候補を選ぶ。文節ごとに、変えるなら選んだ候補、変えないなら None を返す。
    /// ユーザー辞書の語と、文脈つきの学習が当たっている文節は変えない
    pub fn choose_by_topic(&self, segments: &[TopicSegment], user: &UserData) -> Vec<Option<String>> {
        let Some(vectors) = self.topic() else {
            return vec![None; segments.len()];
        };
        let contents: Vec<Content> = segments
            .iter()
            .map(|s| {
                let (reading, surface) = self.content_word(&s.reading, &s.surface, user);
                let vector = vectors.find(&surface);
                Content { reading, surface, vector }
            })
            .collect();
        let surfaces: Vec<String> = contents.iter().map(|c| c.surface.clone()).collect();
        (0..segments.len())
            .map(|i| self.choose_one(vectors, segments, &contents, &surfaces, i, user))
            .collect()
    }

    fn choose_one(
        &self,
        vectors: &TopicVectors,
        segments: &[TopicSegment],
        contents: &[Content],
        surfaces: &[String],
        i: usize,
        user: &UserData,
    ) -> Option<String> {
        let (seg, content) = (&segments[i], &contents[i]);
        let current = content.vector?;
        if seg.keep {
            return None;
        }
        let current_cost = self.noun_cost(&content.reading, &content.surface)?;
        let words = &user.dictionary;
        if words.lookup(&content.reading).iter().any(|&w| words.word(w).surface == content.surface) {
            return None;
        }
        let (adjacent, topics) = match surfaces[..i].split_last() {
            Some((last, rest)) => (Some(last.as_str()), rest),
            None => (None, &[][..]),
        };
        if user.context.knows(&seg.reading, adjacent, topics) {
            return None;
        }
        // ほかの語のベクトルを、ありふれた語ほど軽くして足す。同じ語は、同じ読みの語を選ぶ手がかりにしない
        let mut topic = vec![0.0; vectors.dims];
        let mut count = 0;
        for (j, other) in contents.iter().enumerate() {
            let Some(v) = other.vector.filter(|&v| j != i && v != current) else { continue };
            count += 1;
            let weight = vectors.weight(v);
            for (t, x) in topic.iter_mut().zip(vectors.vector(v)) {
                *t += x * weight;
            }
        }
        if count < MIN_CONTEXT_WORDS {
            return None;
        }
        let learned = user.history.contains(&seg.reading, &seg.surface)
            || user.history.contains(&content.reading, &content.surface);
        let base = vectors.similarity(current, &topic) + MARGIN + if learned { LEARNED_MARGIN } else { 0.0 };
        let tail = seg.surface.strip_prefix(&content.surface)?;
        let mut best: Option<(f32, &String)> = None;
        for candidate in &seg.candidates {
            // 後ろに付く語（助詞など）が同じで、自立語だけが違う候補に限る
            let Some(word) = candidate.strip_suffix(tail).filter(|w| *w != content.surface) else { continue };
            let Some(v) = vectors.find(word) else { continue };
            let Some(cost) = self.noun_cost(&content.reading, word) else { continue };
            let gain = vectors.similarity(v, &topic) - base - COST_MARGIN * (cost - current_cost).max(0) as f32 / 1000.0;
            if gain > 0.0 && best.is_none_or(|(g, _)| gain > g) {
                best = Some((gain, candidate));
            }
        }
        best.map(|(_, c)| c.clone())
    }

    /// 辞書にある名詞としてのコスト。名詞になければ None（用言や接尾の語は、話題では選ばない）
    fn noun_cost(&self, reading: &str, surface: &str) -> Option<i32> {
        let dict = self.dictionary();
        dict.lookup(reading)
            .iter()
            .filter(|e| dict.is_noun(e.lid) && dict.is_noun(e.rid) && e.surface.resolve(reading) == surface)
            .map(|e| e.cost as i32)
            .min()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::dict::{Dictionary, DictionaryBuilder, RawEntry};
    use crate::history::Committed;
    use crate::user_dict::UserPos;

    fn vectors() -> TopicVectors {
        let words = [
            ("賛成", [0.0, 1.0]),
            ("酸性", [1.0, 0.0]),
            ("液体", [1.0, 0.0]),
            ("実験", [0.9, 0.1]),
            ("溶液", [0.9, 0.1]),
            ("試薬", [1.0, 0.1]),
            ("会議", [0.0, 1.0]),
            ("議案", [0.1, 0.9]),
            ("委員", [0.1, 1.0]),
            ("採決", [0.0, 0.9]),
        ];
        let words = words.iter().map(|(w, v)| (w.to_string(), 1.0, v.to_vec())).collect();
        TopicVectors::from_bytes(TopicVectors::build(words)).unwrap()
    }

    fn engine() -> Engine {
        engine_without_topic().with_topic(vectors())
    }

    fn engine_without_topic() -> Engine {
        let mut b = DictionaryBuilder::new(3, 1);
        b.set_user_pos(UserPos::Noun, 1);
        b.set_noun(1, true);
        b.set_functional(2, true);
        for (reading, id, cost, surface) in [
            ("さんせい", 1, 3000, "賛成"),
            ("さんせい", 1, 3500, "酸性"),
            ("えきたい", 1, 3000, "液体"),
            ("じっけん", 1, 3000, "実験"),
            ("かいぎ", 1, 3000, "会議"),
            ("ぎあん", 1, 3000, "議案"),
            ("ようえき", 1, 3000, "溶液"),
            ("しやく", 1, 3000, "試薬"),
            ("いいん", 1, 3000, "委員"),
            ("さいけつ", 1, 3000, "採決"),
            ("は", 2, 100, "は"),
        ] {
            b.add_entry(RawEntry { reading: reading.into(), lid: id, rid: id, cost, surface: surface.into() });
        }
        Engine::new(Dictionary::from_bytes(b.build().unwrap()).unwrap())
    }

    fn seg(reading: &str, candidates: &[&str]) -> TopicSegment {
        TopicSegment {
            reading: reading.into(),
            surface: candidates[0].into(),
            candidates: candidates.iter().map(|s| s.to_string()).collect(),
            keep: false,
        }
    }

    fn science() -> Vec<TopicSegment> {
        vec![
            seg("じっけん", &["実験"]),
            seg("ようえき", &["溶液"]),
            seg("しやく", &["試薬"]),
            seg("えきたいは", &["液体は"]),
            seg("さんせいは", &["賛成は", "酸性は"]),
        ]
    }

    #[test]
    fn chooses_homophone_near_the_topic() {
        let e = engine();
        let user = UserData::default();
        assert_eq!(e.choose_by_topic(&science(), &user), [None, None, None, None, Some("酸性は".into())]);
        // 話題に合っていれば変えない
        let meeting = [
            seg("かいぎ", &["会議"]),
            seg("ぎあん", &["議案"]),
            seg("いいん", &["委員"]),
            seg("さいけつ", &["採決"]),
            seg("さんせいは", &["賛成は", "酸性は"]),
        ];
        assert_eq!(e.choose_by_topic(&meeting, &user), vec![None; 5]);
        // 手がかりが足りない（3語）・単語ベクトルがないなら変えない
        assert_eq!(e.choose_by_topic(&science()[1..], &user), vec![None; 4]);
        assert_eq!(engine_without_topic().choose_by_topic(&science(), &user), vec![None; 5]);
    }

    #[test]
    fn respects_the_user() {
        let e = engine();
        // 自分で選んだ文節
        let mut kept = science();
        kept[4].keep = true;
        assert_eq!(e.choose_by_topic(&kept, &UserData::default())[4], None);
        // ユーザー辞書の語
        let mut user = UserData::default();
        user.dictionary.add("さんせい", "賛成", UserPos::Noun).unwrap();
        assert_eq!(e.choose_by_topic(&science(), &user)[4], None);
        // 文脈つきの学習。前の語が同じときだけ効く
        let mut user = UserData::default();
        user.context.record(crate::context::ContextKind::Adjacent, "液体", "さんせいは", "賛成は", false);
        assert_eq!(e.choose_by_topic(&science(), &user)[4], None);
        let mut other = UserData::default();
        other.context.record(crate::context::ContextKind::Adjacent, "会議", "さんせいは", "賛成は", false);
        assert!(e.choose_by_topic(&science(), &other)[4].is_some());
        // 文脈なしの学習だけなら、差がはっきりしていれば変える
        let mut user = UserData::default();
        user.history.commit(&[Committed { reading: "さんせいは".into(), surface: "賛成は".into(), was_first: false }]);
        assert!(e.choose_by_topic(&science(), &user)[4].is_some());
    }

    #[test]
    fn rejects_broken_vectors() {
        let good = vectors().bytes().to_vec();
        assert!(TopicVectors::from_bytes(vec![]).is_err());
        assert!(TopicVectors::from_bytes(good[..good.len() - 1].to_vec()).is_err());
        let mut huge = good.clone();
        huge[8..16].fill(0xff);
        assert!(TopicVectors::from_bytes(huge).is_err());
        let mut order = good;
        order[HEADER_SIZE..HEADER_SIZE + 4].fill(0xff);
        assert!(TopicVectors::from_bytes(order).is_err());
    }
}
