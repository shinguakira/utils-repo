use anyhow::Result;
use clap::Parser;
use colored::Colorize;
use common::{envparse, output};
use std::collections::HashMap;
use std::path::PathBuf;

#[derive(Parser)]
#[command(name = "env-diff", about = "Compare two .env or .properties files")]
struct Cli {
    file_a: PathBuf,
    file_b: PathBuf,
    /// Show actual values (default: masked)
    #[arg(long)]
    values: bool,
    /// Output format: table | json | csv
    #[arg(short, long, default_value = "table")]
    output: String,
}

#[derive(Debug)]
enum DiffKind {
    OnlyInA,
    OnlyInB,
    Changed,
    Same,
}

#[derive(Debug)]
struct DiffEntry {
    key: String,
    val_a: String,
    val_b: String,
    kind: DiffKind,
}

fn main() {
    let cli = Cli::parse();
    if let Err(e) = run(&cli) {
        output::error(&e.to_string());
        std::process::exit(1);
    }
}

fn parse_file(path: &PathBuf) -> Result<HashMap<String, String>> {
    let text = std::fs::read_to_string(path)
        .map_err(|_| anyhow::anyhow!("Cannot read: {}", path.display()))?;
    let filename = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("");
    let entries = if filename.ends_with(".properties") {
        let (e, _, _) = envparse::parse_properties(&text, filename);
        e
    } else {
        let (e, _) = envparse::parse_env(&text);
        e
    };
    Ok(entries
        .into_iter()
        .map(|e| (e.key, e.value))
        .collect())
}

fn mask_value(val: &str) -> String {
    if val.is_empty() {
        "(empty)".to_string()
    } else if val.len() <= 2 {
        format!("{}****", val)
    } else {
        format!("{}****", &val[..2])
    }
}

fn run(cli: &Cli) -> Result<()> {
    let map_a = parse_file(&cli.file_a)?;
    let map_b = parse_file(&cli.file_b)?;

    let mut all_keys: Vec<String> = {
        let mut keys: std::collections::HashSet<String> =
            map_a.keys().cloned().chain(map_b.keys().cloned()).collect();
        let mut v: Vec<String> = keys.drain().collect();
        v.sort();
        v
    };

    let mut diffs: Vec<DiffEntry> = Vec::new();
    for key in &all_keys {
        let va = map_a.get(key).cloned().unwrap_or_default();
        let vb = map_b.get(key).cloned().unwrap_or_default();
        let kind = match (map_a.contains_key(key), map_b.contains_key(key)) {
            (true, false) => DiffKind::OnlyInA,
            (false, true) => DiffKind::OnlyInB,
            _ if va != vb => DiffKind::Changed,
            _ => DiffKind::Same,
        };
        diffs.push(DiffEntry {
            key: key.clone(),
            val_a: va,
            val_b: vb,
            kind,
        });
    }

    let has_diff = diffs.iter().any(|d| !matches!(d.kind, DiffKind::Same));
    if !has_diff {
        output::info("Files are identical — no differences found.");
        return Ok(());
    }

    match cli.output.as_str() {
        "json" => print_json(&diffs, cli.values),
        "csv" => print_csv(&diffs, cli.values),
        _ => print_table(&diffs, cli.values),
    }

    Ok(())
}

fn display_val(val: &str, show: bool) -> String {
    if show { val.to_string() } else { mask_value(val) }
}

fn print_table(diffs: &[DiffEntry], show_values: bool) {
    println!("{:<40} {:<20} {:<20} {}", "Key", "File A", "File B", "Status");
    println!("{}", "-".repeat(90));
    for d in diffs {
        if matches!(d.kind, DiffKind::Same) {
            continue;
        }
        let va = display_val(&d.val_a, show_values);
        let vb = display_val(&d.val_b, show_values);
        let (status, line) = match d.kind {
            DiffKind::OnlyInA => {
                let s = "only-in-a";
                let l = format!("{:<40} {:<20} {:<20} {}", d.key, va, "", s);
                (s, l.red().to_string())
            }
            DiffKind::OnlyInB => {
                let s = "only-in-b";
                let l = format!("{:<40} {:<20} {:<20} {}", d.key, "", vb, s);
                (s, l.green().to_string())
            }
            DiffKind::Changed => {
                let s = "changed";
                let l = format!("{:<40} {:<20} {:<20} {}", d.key, va, vb, s);
                (s, l.yellow().to_string())
            }
            DiffKind::Same => unreachable!(),
        };
        println!("{}", line);
    }
}

fn print_json(diffs: &[DiffEntry], show_values: bool) {
    let mut only_a = serde_json::Map::new();
    let mut only_b = serde_json::Map::new();
    let mut changed = serde_json::Map::new();

    for d in diffs {
        match d.kind {
            DiffKind::OnlyInA => {
                only_a.insert(d.key.clone(), serde_json::Value::String(display_val(&d.val_a, show_values)));
            }
            DiffKind::OnlyInB => {
                only_b.insert(d.key.clone(), serde_json::Value::String(display_val(&d.val_b, show_values)));
            }
            DiffKind::Changed => {
                let mut entry = serde_json::Map::new();
                entry.insert("a".to_string(), serde_json::Value::String(display_val(&d.val_a, show_values)));
                entry.insert("b".to_string(), serde_json::Value::String(display_val(&d.val_b, show_values)));
                changed.insert(d.key.clone(), serde_json::Value::Object(entry));
            }
            DiffKind::Same => {}
        }
    }

    let result = serde_json::json!({
        "onlyInA": only_a,
        "onlyInB": only_b,
        "changed": changed,
    });
    println!("{}", serde_json::to_string_pretty(&result).unwrap());
}

fn print_csv(diffs: &[DiffEntry], show_values: bool) {
    println!("key,status,value_a,value_b");
    for d in diffs {
        if matches!(d.kind, DiffKind::Same) {
            continue;
        }
        let va = display_val(&d.val_a, show_values);
        let vb = display_val(&d.val_b, show_values);
        let status = match d.kind {
            DiffKind::OnlyInA => "only-in-a",
            DiffKind::OnlyInB => "only-in-b",
            DiffKind::Changed => "changed",
            DiffKind::Same => "same",
        };
        println!("{},{},{},{}", d.key, status, va, vb);
    }
}
