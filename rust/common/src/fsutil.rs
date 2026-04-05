use anyhow::{Context, Result};
use sha2::{Digest, Sha256};
use std::io::Read;
use std::path::{Path, PathBuf};
use walkdir::WalkDir;

pub fn walk_dir(
    dir: &Path,
    recursive: bool,
    files_only: bool,
    dirs_only: bool,
) -> Result<Vec<PathBuf>> {
    let mut paths = Vec::new();
    let walker = if recursive {
        WalkDir::new(dir)
    } else {
        WalkDir::new(dir).max_depth(1)
    };
    for entry in walker.into_iter().filter_map(|e| e.ok()) {
        if entry.path() == dir {
            continue;
        }
        let ft = entry.file_type();
        if files_only && !ft.is_file() {
            continue;
        }
        if dirs_only && !ft.is_dir() {
            continue;
        }
        paths.push(entry.path().to_path_buf());
    }
    Ok(paths)
}

pub fn parse_size(s: &str) -> Result<u64> {
    let s = s.trim().to_lowercase();
    let (num_str, multiplier): (&str, u64) = if s.ends_with("tb") {
        (&s[..s.len() - 2], 1024u64 * 1024 * 1024 * 1024)
    } else if s.ends_with("gb") {
        (&s[..s.len() - 2], 1024u64 * 1024 * 1024)
    } else if s.ends_with("mb") {
        (&s[..s.len() - 2], 1024u64 * 1024)
    } else if s.ends_with("kb") {
        (&s[..s.len() - 2], 1024u64)
    } else if s.ends_with('b') {
        (&s[..s.len() - 1], 1u64)
    } else {
        (s.as_str(), 1u64)
    };
    let n: f64 = num_str
        .trim()
        .parse()
        .with_context(|| format!("Invalid size: {s}"))?;
    Ok((n * multiplier as f64) as u64)
}

pub fn hash_file(path: &Path) -> Result<String> {
    let mut file = std::fs::File::open(path)
        .with_context(|| format!("Cannot open: {}", path.display()))?;
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 8192];
    loop {
        let n = file.read(&mut buf)?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    Ok(hex::encode(hasher.finalize()))
}

pub fn file_size(path: &Path) -> Result<u64> {
    Ok(std::fs::metadata(path)?.len())
}

pub fn ensure_dir(path: &Path) -> Result<()> {
    std::fs::create_dir_all(path)
        .with_context(|| format!("Cannot create directory: {}", path.display()))
}
