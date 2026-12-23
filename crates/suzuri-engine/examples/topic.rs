//! 話題による候補の選び直しが、どれだけ正しく直し、どれだけ誤って変えるかを例文（topic.tsv）で確かめる。
//!
//! `cargo run -p suzuri-engine --release --example topic`

use std::path::Path;
use std::time::Instant;

use suzuri_engine::dict::Dictionary;
use suzuri_engine::topic::{TopicSegment, TopicVectors};
use suzuri_engine::{Engine, UserData};

fn main() {
    let resources = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../src-tauri/resources");
    let dict = Dictionary::open(&resources.join("suzuri.dict")).expect("辞書を開けません");
    let vectors = TopicVectors::open(&resources.join("suzuri.topic")).expect("単語ベクトルを開けません");
    let engine = Engine::new(dict).with_topic(vectors);
    let user = UserData::default();
    let mut totals: Vec<(String, [usize; 3])> = Vec::new();
    let mut slowest = std::time::Duration::ZERO;
    for line in include_str!("topic.tsv").lines() {
        let Some((reading, correct)) = line.split_once('\t') else {
            totals.push((line.trim_start_matches("# ").to_owned(), [0; 3]));
            continue;
        };
        let segments: Vec<TopicSegment> = engine
            .convert(reading, &user)
            .segments
            .into_iter()
            .map(|s| TopicSegment {
                reading: s.reading,
                surface: s.candidates[0].clone(),
                candidates: s.candidates,
                keep: false,
            })
            .collect();
        let t = Instant::now();
        let chosen = engine.choose_by_topic(&segments, &user);
        slowest = slowest.max(t.elapsed());
        for (s, c) in segments.iter().zip(chosen) {
            let Some(c) = c else { continue };
            let word = |full: &str| engine.content_word(&s.reading, full, &user).1;
            let (before, after) = (correct.contains(&word(&s.surface)), correct.contains(&word(&c)));
            let (kind, mark) = match (before, after) {
                (false, true) => (0, "○"),
                (true, false) => (1, "×"),
                _ => (2, "△"),
            };
            totals.last_mut().unwrap().1[kind] += 1;
            println!("{mark} {} → {c}（{}…）", s.surface, correct.chars().take(20).collect::<String>());
        }
    }
    for (name, [good, bad, other]) in totals.iter().filter(|(_, n)| n.iter().sum::<usize>() > 0) {
        println!("{name}: 正しく直した {good}、誤って変えた {bad}、どちらとも言えない {other}");
    }
    println!("一番長くかかった文: {slowest:?}");
}
