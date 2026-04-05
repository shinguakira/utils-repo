use anyhow::Result;
use clap::Parser;
use colored::Colorize;
use common::{fsutil, output};
use regex::Regex;
use std::collections::HashSet;
use std::path::{Path, PathBuf};

#[derive(Parser)]
#[command(name = "rename", about = "Bulk rename files and folders")]
struct Cli {
    /// Directory or path to rename inside
    path: PathBuf,
    /// Find string or /regex/flags in name
    #[arg(long)]
    find: Option<String>,
    /// Replacement string (supports $1 capture groups)
    #[arg(long, default_value = "")]
    replace: String,
    /// Add prefix to each name
    #[arg(long)]
    prefix: Option<String>,
    /// Add suffix before extension
    #[arg(long)]
    suffix: Option<String>,
    /// Replace file extension (e.g. .txt)
    #[arg(long)]
    ext: Option<String>,
    /// Case transform: lower|upper|kebab|snake|camel|title
    #[arg(long)]
    case: Option<String>,
    /// Add sequential number prefix
    #[arg(long)]
    number: bool,
    /// Starting number for --number
    #[arg(long, default_value_t = 1)]
    number_start: usize,
    /// Padding width for --number
    #[arg(long, default_value_t = 3)]
    number_pad: usize,
    /// Only rename files
    #[arg(long)]
    files_only: bool,
    /// Only rename directories
    #[arg(long)]
    dirs_only: bool,
    /// Recurse into subdirectories
    #[arg(short, long)]
    recursive: bool,
    /// Show changes without renaming
    #[arg(short = 'n', long = "dry-run")]
    dry_run: bool,
}

fn main() {
    let cli = Cli::parse();
    if let Err(e) = run(&cli) {
        output::error(&e.to_string());
        std::process::exit(1);
    }
}

fn run(cli: &Cli) -> Result<()> {
    if !cli.path.exists() {
        return Err(anyhow::anyhow!("Path not found: {}", cli.path.display()));
    }

    // Build regex if --find is set
    let find_re = if let Some(find) = &cli.find {
        Some(build_regex(find)?)
    } else {
        None
    };

    // Collect paths to process
    let mut paths = fsutil::walk_dir(&cli.path, cli.recursive, !cli.dirs_only, !cli.files_only)?;
    // Process deepest paths first (most path components first)
    paths.sort_by(|a, b| {
        b.components().count().cmp(&a.components().count())
    });

    // Filter out root
    paths.retain(|p| p != &cli.path);

    // Apply filters
    if cli.files_only {
        paths.retain(|p| p.is_file());
    } else if cli.dirs_only {
        paths.retain(|p| p.is_dir());
    }

    println!("{:<50} {:<50} {}", "Old Name", "New Name", "Status");
    println!("{}", "-".repeat(110));

    let mut new_names: HashSet<PathBuf> = HashSet::new();
    let mut num = cli.number_start;

    for path in &paths {
        let parent = path.parent().unwrap_or(Path::new("."));
        let old_name = path
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("")
            .to_string();
        let mut new_name = old_name.clone();

        // 1. find/replace
        if let Some(re) = &find_re {
            new_name = re
                .replace_all(&new_name, cli.replace.as_str())
                .into_owned();
        }

        // 2. case transform (applied to stem, not extension)
        if let Some(case) = &cli.case {
            let p = Path::new(&new_name);
            let stem = p.file_stem().and_then(|s| s.to_str()).unwrap_or(&new_name);
            let ext_part = p
                .extension()
                .and_then(|e| e.to_str())
                .map(|e| format!(".{}", e))
                .unwrap_or_default();
            let transformed = apply_case(stem, case)?;
            new_name = format!("{}{}", transformed, ext_part);
        }

        // 3. prefix / suffix / ext
        if let Some(prefix) = &cli.prefix {
            new_name = format!("{}{}", prefix, new_name);
        }
        if let Some(suffix) = &cli.suffix {
            let p = Path::new(&new_name);
            let stem = p.file_stem().and_then(|s| s.to_str()).unwrap_or(&new_name);
            let ext_part = p
                .extension()
                .and_then(|e| e.to_str())
                .map(|e| format!(".{}", e))
                .unwrap_or_default();
            new_name = format!("{}{}{}", stem, suffix, ext_part);
        }
        if let Some(new_ext) = &cli.ext {
            let p = Path::new(&new_name);
            let stem = p.file_stem().and_then(|s| s.to_str()).unwrap_or(&new_name);
            new_name = format!("{}{}", stem, new_ext);
        }

        // 4. number prefix
        if cli.number {
            new_name = format!(
                "{:0>pad$}_{}",
                num,
                new_name,
                pad = cli.number_pad
            );
            num += 1;
        }

        let new_path = parent.join(&new_name);

        // Collision detection
        let status = if new_name == old_name {
            "skip".to_string()
        } else if new_names.contains(&new_path) || (new_path.exists() && new_path != *path) {
            "collision".to_string()
        } else {
            "rename".to_string()
        };

        new_names.insert(new_path.clone());

        let status_colored = match status.as_str() {
            "rename" => status.green().to_string(),
            "skip" => status.dimmed().to_string(),
            _ => status.red().to_string(),
        };

        println!(
            "{:<50} {:<50} {}",
            old_name, new_name, status_colored
        );

        if status == "collision" {
            output::error(&format!(
                "Naming conflict: {} → {}",
                old_name, new_name
            ));
            std::process::exit(1);
        }

        if !cli.dry_run && status == "rename" {
            std::fs::rename(path, &new_path).map_err(|e| {
                anyhow::anyhow!("Cannot rename {}: {e}", path.display())
            })?;
        }
    }

    Ok(())
}

fn build_regex(find: &str) -> Result<Regex> {
    // Support /pattern/flags syntax
    if find.starts_with('/') {
        let end = find.rfind('/').unwrap_or(0);
        if end > 0 {
            let pattern = &find[1..end];
            let flags = &find[end + 1..];
            let mut prefix = String::new();
            if flags.contains('i') {
                prefix.push_str("(?i)");
            }
            if flags.contains('s') {
                prefix.push_str("(?s)");
            }
            if flags.contains('m') {
                prefix.push_str("(?m)");
            }
            return Regex::new(&format!("{}{}", prefix, pattern))
                .map_err(|e| anyhow::anyhow!("Invalid regex {:?}: {e}", find));
        }
    }
    // Literal string — escape regex metacharacters
    Regex::new(&regex::escape(find))
        .map_err(|e| anyhow::anyhow!("Invalid regex {:?}: {e}", find))
}

fn split_words(s: &str) -> Vec<String> {
    // Split on whitespace, hyphens, underscores, dots
    let re = Regex::new(r"[\s\-_\.]+").unwrap();
    re.split(s)
        .filter(|w| !w.is_empty())
        .map(|w| w.to_string())
        .collect()
}

fn apply_case(s: &str, case: &str) -> Result<String> {
    let words = split_words(s);
    match case {
        "lower" => Ok(s.to_lowercase()),
        "upper" => Ok(s.to_uppercase()),
        "kebab" => Ok(words
            .iter()
            .map(|w| w.to_lowercase())
            .collect::<Vec<_>>()
            .join("-")),
        "snake" => Ok(words
            .iter()
            .map(|w| w.to_lowercase())
            .collect::<Vec<_>>()
            .join("_")),
        "camel" => {
            let mut result = String::new();
            for (i, w) in words.iter().enumerate() {
                if i == 0 {
                    result.push_str(&w.to_lowercase());
                } else {
                    let mut chars = w.chars();
                    if let Some(first) = chars.next() {
                        result.push_str(&first.to_uppercase().to_string());
                        result.push_str(&chars.as_str().to_lowercase());
                    }
                }
            }
            Ok(result)
        }
        "title" => {
            let titled: Vec<String> = words
                .iter()
                .map(|w| {
                    let mut chars = w.chars();
                    match chars.next() {
                        None => String::new(),
                        Some(first) => {
                            first.to_uppercase().to_string()
                                + &chars.as_str().to_lowercase()
                        }
                    }
                })
                .collect();
            Ok(titled.join(" "))
        }
        other => Err(anyhow::anyhow!("Unknown case style: {}", other)),
    }
}
