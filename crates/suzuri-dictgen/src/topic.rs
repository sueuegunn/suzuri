//! chiVe（日本語の単語ベクトル）を取得し、話題による候補の選び直しに使う小さな形に縮める。
//!
//! よく使う語から READ_WORDS 語を読み、主成分分析で次元を減らして、Mozc の辞書にある表記だけを残す。

use std::collections::HashSet;
use std::fs::{self, File};
use std::io::{BufRead, BufReader, Read, Write};
use std::path::Path;

use sha2::{Digest, Sha256};
use suzuri_engine::topic::TopicVectors;

use crate::Result;

const URL: &str = "https://sudachi.s3-ap-northeast-1.amazonaws.com/chive/chive-1.3-mc90.tar.gz";
const HASH: &str = "885c7db3b8cd8ad1311ac32eafc874007f45010791b3c1f1e934a2aa0c7d22b0";
const FILE: &str = "chive-1.3-mc90.tar.gz";
const SOURCE_DIMS: usize = 300;
const DIMS: usize = 100;
/// 頻度の高い順に読む語の数
const READ_WORDS: usize = 250_000;
/// 語の重みは 順位 ÷（順位 + これ）。ありふれた語（「こと」「今日」）ほど話題の手がかりとして軽くする
const WEIGHT_RANK: f32 = 3000.0;

/// 単語ベクトルのファイルの中身と、chiVe のライセンスを返す。`surfaces` は Mozc の辞書にある表記
pub fn build(cache: &Path, surfaces: &HashSet<String>) -> Result<(Vec<u8>, String)> {
    let path = cache.join(FILE);
    fetch(&path)?;
    let mut license = String::new();
    let mut words: Vec<String> = Vec::new();
    let mut data: Vec<f32> = Vec::new();
    // ライセンスはベクトルの後ろに入っているので、最後まで読む
    let mut archive = tar::Archive::new(flate2::read::GzDecoder::new(BufReader::new(File::open(&path)?)));
    for entry in archive.entries()? {
        let mut entry = entry?;
        let name = entry.path()?.to_string_lossy().into_owned();
        if name.ends_with("/LICENSE") {
            entry.read_to_string(&mut license)?;
        } else if name.ends_with(".txt") {
            read_vectors(BufReader::new(entry), &mut words, &mut data)?;
        }
    }
    if license.is_empty() || words.is_empty() {
        return Err("chiVe のファイルの中身が違います".into());
    }
    reduce(&mut data);
    let kept = words
        .into_iter()
        .enumerate()
        .filter(|(_, w)| w.chars().all(is_kanji_or_katakana) && surfaces.contains(w))
        .map(|(i, w)| (w, i as f32 / (i as f32 + WEIGHT_RANK), data[i * DIMS..(i + 1) * DIMS].to_vec()))
        .collect();
    Ok((TopicVectors::build(kept), license))
}

/// 送りがなのある語や数字・英字は、同音語を選ぶ手がかりになりにくいので使わない
fn is_kanji_or_katakana(c: char) -> bool {
    matches!(c, '一'..='龥' | '々' | 'ァ'..='ヴ' | 'ー')
}

/// 大きいので、メモリに載せずにファイルへ書きながらハッシュ値を求める
fn fetch(path: &Path) -> Result<()> {
    if path.exists() && hash_file(path)? == HASH {
        return Ok(());
    }
    println!("取得中: {URL}（約 560 MB）");
    fs::create_dir_all(path.parent().unwrap())?;
    let partial = path.with_extension("partial");
    let mut out = File::create(&partial)?;
    std::io::copy(&mut ureq::get(URL).call()?.into_body().into_reader(), &mut out)?;
    out.flush()?;
    drop(out);
    let actual = hash_file(&partial)?;
    if actual != HASH {
        return Err(format!("chiVe のハッシュ値が一致しません（期待 {HASH}、実際 {actual}）").into());
    }
    fs::rename(partial, path)?;
    Ok(())
}

fn hash_file(path: &Path) -> Result<String> {
    let mut hasher = Sha256::new();
    std::io::copy(&mut File::open(path)?, &mut hasher)?;
    Ok(hasher.finalize().iter().map(|b| format!("{b:02x}")).collect())
}

/// 1行目が「語数 次元」、以降が「語 値 値 …」。長さ1にそろえて読む
fn read_vectors(reader: impl BufRead, words: &mut Vec<String>, data: &mut Vec<f32>) -> Result<()> {
    for line in reader.lines().skip(1).take(READ_WORDS) {
        let line = line?;
        let mut cols = line.split(' ');
        let word = cols.next().unwrap_or_default();
        let start = data.len();
        for c in cols {
            data.push(c.parse()?);
        }
        if data.len() - start != SOURCE_DIMS {
            return Err(format!("chiVe の行の形式が違います: {word}").into());
        }
        normalize(&mut data[start..]);
        words.push(word.to_owned());
    }
    Ok(())
}

fn normalize(v: &mut [f32]) {
    let norm = v.iter().map(|x| x * x).sum::<f32>().sqrt();
    if norm > 0.0 {
        v.iter_mut().for_each(|x| *x /= norm);
    }
}

/// 平均を引き、主成分の大きい方から DIMS 次元に落として、長さ1にそろえる
fn reduce(data: &mut Vec<f32>) {
    let n = data.len() / SOURCE_DIMS;
    let mut mean = vec![0f64; SOURCE_DIMS];
    for row in data.chunks_exact(SOURCE_DIMS) {
        mean.iter_mut().zip(row).for_each(|(m, &x)| *m += x as f64);
    }
    mean.iter_mut().for_each(|m| *m /= n as f64);
    for row in data.chunks_exact_mut(SOURCE_DIMS) {
        row.iter_mut().zip(&mean).for_each(|(x, m)| *x -= *m as f32);
    }
    let mut cov = vec![0f64; SOURCE_DIMS * SOURCE_DIMS];
    for row in data.chunks_exact(SOURCE_DIMS) {
        for i in 0..SOURCE_DIMS {
            let x = row[i] as f64;
            for (c, &y) in cov[i * SOURCE_DIMS..][..SOURCE_DIMS].iter_mut().zip(row) {
                *c += x * y as f64;
            }
        }
    }
    let axes = principal_axes(cov, SOURCE_DIMS, DIMS);
    let mut out = Vec::with_capacity(n * DIMS);
    for row in data.chunks_exact(SOURCE_DIMS) {
        let start = out.len();
        out.extend(axes.iter().map(|a| a.iter().zip(row).map(|(p, &x)| *p as f32 * x).sum::<f32>()));
        normalize(&mut out[start..]);
    }
    *data = out;
}

/// 対称行列の、固有値の大きい方から `k` 本の固有ベクトル（ヤコビ法）
fn principal_axes(mut a: Vec<f64>, n: usize, k: usize) -> Vec<Vec<f64>> {
    let mut v = vec![0f64; n * n];
    (0..n).for_each(|i| v[i * n + i] = 1.0);
    let total: f64 = a.iter().map(|x| x * x).sum();
    for _ in 0..50 {
        let off: f64 = (0..n).flat_map(|i| (0..i).map(move |j| (i, j))).map(|(i, j)| a[i * n + j].powi(2)).sum();
        if off <= total * 1e-18 {
            break;
        }
        for p in 0..n {
            for q in p + 1..n {
                let apq = a[p * n + q];
                if apq == 0.0 {
                    continue;
                }
                let theta = (a[q * n + q] - a[p * n + p]) / (2.0 * apq);
                let t = theta.signum() / (theta.abs() + (theta * theta + 1.0).sqrt());
                let c = 1.0 / (t * t + 1.0).sqrt();
                let s = t * c;
                for i in 0..n {
                    let (x, y) = (a[i * n + p], a[i * n + q]);
                    (a[i * n + p], a[i * n + q]) = (c * x - s * y, s * x + c * y);
                }
                for i in 0..n {
                    let (x, y) = (a[p * n + i], a[q * n + i]);
                    (a[p * n + i], a[q * n + i]) = (c * x - s * y, s * x + c * y);
                    // v は固有ベクトルを行に持つ
                    let (x, y) = (v[p * n + i], v[q * n + i]);
                    (v[p * n + i], v[q * n + i]) = (c * x - s * y, s * x + c * y);
                }
            }
        }
    }
    let mut order: Vec<usize> = (0..n).collect();
    order.sort_by(|&i, &j| a[j * n + j].total_cmp(&a[i * n + i]));
    order[..k].iter().map(|&i| v[i * n..(i + 1) * n].to_vec()).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_principal_axes() {
        // 固有値 5（向き (1,1,0)）、2（(0,0,1)）、1（(1,-1,0)）
        let axes = principal_axes(vec![3.0, 2.0, 0.0, 2.0, 3.0, 0.0, 0.0, 0.0, 2.0], 3, 2);
        let r = 0.5f64.sqrt();
        assert!((axes[0][0].abs() - r).abs() < 1e-9 && (axes[0][0] - axes[0][1]).abs() < 1e-9);
        assert!((axes[1][2].abs() - 1.0).abs() < 1e-9);
    }
}
