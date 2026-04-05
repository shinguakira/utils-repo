use anyhow::Result;
use clap::Parser;
use colored::Colorize;
use common::{fsutil, output};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::time::SystemTime;

#[derive(Parser)]
#[command(name = "dedup", about = "Find and remove duplicate files by SHA-256 hash")]
struct Cli {
    /// Directory to scan
    dir: PathBuf,
    /// Recurse into subdirectories
    #[arg(short, long)]
    recursive: bool,
    /// Action: list | delete | move
    #[arg(long, default_value = "list")]
    action: String,
    /// Destination directory for --action move
    #[arg(long)]
    move_to: Option<PathBuf>,
    /// Keep strategy: first | last | shortest-path
    #[arg(long, default_value = "first")]
    keep: String,
    /// Skip files smaller than this (e.g. 1kb)
    #[arg(long)]
    min_size: Option<String>,
    /// Show what would happen without executing
    #[arg(short = 'n', long = "dry-run")]
    dry_run: bool,
    /// Write JSON report to file
    #[arg(short, long)]
    output: Option<PathBuf>,
}

fn main() {
    let cli = Cli::parse();
    if let Err(e) = run(&cli) {
        output::error(&e.to_string());
        std::process::exit(1);
    }
}

fn run(cli: &Cli) -> Result<()> {
    if !cli.dir.is_dir() {
        return Err(anyhow::anyhow!(
            "Cannot read directory: {}",
            cli.dir.display()
        ));
    }

    let min_size = cli
        .min_size
        .as_deref()
        .map(fsutil::parse_size)
        .transpose()?
        .unwrap_or(0);

    let files = fsutil::walk_dir(&cli.dir, cli.recursive, true, false)?;

    // Filter by min_size and hash
    let mut hash_map: HashMap<String, Vec<PathBuf>> = HashMap::new();
    for path in &files {
        let size = fsutil::file_size(path).unwrap_or(0);
        if size < min_size {
            continue;
        }
        match fsutil::hash_file(path) {
            Ok(hash) => hash_map.entry(hash).or_default().push(path.clone()),
            Err(e) => output::warn(&format!("Cannot hash {}: {e}", path.display())),
        }
    }

    // Find groups with duplicates
    let mut groups: Vec<(String, Vec<PathBuf>)> = hash_map
        .into_iter()
        .filter(|(_, paths)| paths.len() > 1)
        .collect();
    groups.sort_by(|a, b| a.0.cmp(&b.0));

    if groups.is_empty() {
        output::success("No duplicates found.");
        return Ok(());
    }

    // Determine keeper for each group
    let mut report = Vec::new();
    let mut total_dups = 0usize;

    for (hash, mut paths) in groups {
        // Sort paths for determinism first
        paths.sort();
        let keeper_idx = pick_keeper(&paths, &cli.keep)?;
        let keeper = paths.remove(keeper_idx);
        let dups = paths;
        total_dups += dups.len();

        // Print group info
        let short_hash = &hash[..8];
        println!(
            "{}  keep: {}",
            short_hash.cyan(),
            keeper.display().to_string().green()
        );
        for d in &dups {
            let action_str = match cli.action.as_str() {
                "delete" => "delete",
                "move" => "move",
                _ => "list",
            };
            println!("  {} {}", action_str.red(), d.display());
        }

        // Execute action
        if !cli.dry_run {
            match cli.action.as_str() {
                "delete" => {
                    for d in &dups {
                        if let Err(e) = std::fs::remove_file(d) {
                            output::warn(&format!("Cannot delete {}: {e}", d.display()));
                        }
                    }
                }
                "move" => {
                    let dest = cli.move_to.as_ref().ok_or_else(|| {
                        anyhow::anyhow!("--move-to is required for --action move")
                    })?;
                    fsutil::ensure_dir(dest)?;
                    for d in &dups {
                        let moved = safe_move_dest(dest, d);
                        if let Err(e) = std::fs::rename(d, &moved) {
                            output::warn(&format!("Cannot move {}: {e}", d.display()));
                        }
                    }
                }
                _ => {}
            }
        }

        report.push(serde_json::json!({
            "hash": hash,
            "keeper": keeper.to_string_lossy(),
            "duplicates": dups.iter().map(|p| p.to_string_lossy().into_owned()).collect::<Vec<_>>(),
        }));
    }

    output::success(&format!("Found {} duplicate file(s).", total_dups));

    if let Some(out_path) = &cli.output {
        let json = serde_json::to_string_pretty(&report)?;
        std::fs::write(out_path, &json)?;
        output::success(&format!("Report written to {}", out_path.display()));
    }

    Ok(())
}

fn pick_keeper(paths: &[PathBuf], strategy: &str) -> Result<usize> {
    match strategy {
        "last" => {
            // newest mtime
            let mut best_idx = 0;
            let mut best_mtime = SystemTime::UNIX_EPOCH;
            for (i, p) in paths.iter().enumerate() {
                if let Ok(meta) = std::fs::metadata(p) {
                    if let Ok(mt) = meta.modified() {
                        if mt > best_mtime {
                            best_mtime = mt;
                            best_idx = i;
                        }
                    }
                }
            }
            Ok(best_idx)
        }
        "shortest-path" => {
            let mut best_idx = 0;
            let mut best_len = usize::MAX;
            for (i, p) in paths.iter().enumerate() {
                let sep_count = p.components().count();
                if sep_count < best_len {
                    best_len = sep_count;
                    best_idx = i;
                }
            }
            Ok(best_idx)
        }
        _ => {
            // "first" = oldest mtime
            let mut best_idx = 0;
            let mut best_mtime = SystemTime::now();
            for (i, p) in paths.iter().enumerate() {
                if let Ok(meta) = std::fs::metadata(p) {
                    if let Ok(mt) = meta.modified() {
                        if mt < best_mtime {
                            best_mtime = mt;
                            best_idx = i;
                        }
                    }
                }
            }
            Ok(best_idx)
        }
    }
}

fn safe_move_dest(dest_dir: &Path, src: &Path) -> PathBuf {
    let name = src.file_name().unwrap_or_default();
    let mut candidate = dest_dir.join(name);
    if !candidate.exists() {
        return candidate;
    }
    let stem = src
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("file");
    let ext = src
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| format!(".{}", e))
        .unwrap_or_default();
    let mut n = 2usize;
    loop {
        candidate = dest_dir.join(format!("{}_{}{}", stem, n, ext));
        if !candidate.exists() {
            return candidate;
        }
        n += 1;
    }
}
