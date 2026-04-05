use anyhow::Result;
use clap::{Parser, Subcommand};
use colored::Colorize;
use common::{jsonpath, output};
use serde_json::Value;
use std::path::PathBuf;

#[derive(Parser)]
#[command(name = "json-tool", about = "Lightweight JSON manipulation tool")]
struct Cli {
    /// Write output to file instead of stdout
    #[arg(short, long, global = true)]
    output: Option<PathBuf>,
    #[command(subcommand)]
    command: Cmd,
}

#[derive(Subcommand)]
enum Cmd {
    /// Deep-merge two or more JSON files (later files win)
    Merge {
        #[arg(required = true, num_args = 2..)]
        files: Vec<PathBuf>,
    },
    /// Get value at dot-path
    Get {
        file: PathBuf,
        key_path: String,
    },
    /// Set value at dot-path
    Set {
        file: PathBuf,
        key_path: String,
        value: String,
    },
    /// Delete key at dot-path
    Del {
        file: PathBuf,
        key_path: String,
    },
    /// List keys (optionally at nested path)
    Keys {
        file: PathBuf,
        key_path: Option<String>,
    },
    /// Pretty-print a JSON file
    Fmt {
        file: PathBuf,
    },
    /// Show structural diff between two JSON files
    Diff {
        file_a: PathBuf,
        file_b: PathBuf,
    },
}

fn main() {
    let cli = Cli::parse();
    if let Err(e) = run(cli) {
        output::error(&e.to_string());
        std::process::exit(1);
    }
}

fn read_json(path: &PathBuf) -> Result<Value> {
    let text = std::fs::read_to_string(path)
        .map_err(|_| anyhow::anyhow!("Cannot read: {}", path.display()))?;
    serde_json::from_str(&text)
        .map_err(|e| anyhow::anyhow!("Invalid JSON in {}: {e}", path.display()))
}

fn write_output(out_path: Option<&PathBuf>, content: &str) -> Result<()> {
    if let Some(p) = out_path {
        std::fs::write(p, content)
            .map_err(|e| anyhow::anyhow!("Cannot write {}: {e}", p.display()))?;
        output::success(&format!("Written to {}", p.display()));
    } else {
        println!("{}", content);
    }
    Ok(())
}

fn run(cli: Cli) -> Result<()> {
    match cli.command {
        Cmd::Merge { files } => {
            let mut result = read_json(&files[0])?;
            for f in &files[1..] {
                let src = read_json(f)?;
                result = jsonpath::merge(result, src);
            }
            let out = serde_json::to_string_pretty(&result)?;
            write_output(cli.output.as_ref(), &out)?;
        }

        Cmd::Get { file, key_path } => {
            let obj = read_json(&file)?;
            let val = jsonpath::jget(&obj, &key_path)
                .ok_or_else(|| anyhow::anyhow!("Key not found: {}", key_path))?;
            let out = serde_json::to_string_pretty(&val)?;
            write_output(cli.output.as_ref(), &out)?;
        }

        Cmd::Set { file, key_path, value } => {
            let mut obj = read_json(&file)?;
            let val: Value = serde_json::from_str(&value).unwrap_or(Value::String(value));
            jsonpath::jset(&mut obj, &key_path, val);
            let out = serde_json::to_string_pretty(&obj)?;
            write_output(cli.output.as_ref(), &out)?;
        }

        Cmd::Del { file, key_path } => {
            let mut obj = read_json(&file)?;
            jsonpath::jdel(&mut obj, &key_path);
            let out = serde_json::to_string_pretty(&obj)?;
            write_output(cli.output.as_ref(), &out)?;
        }

        Cmd::Keys { file, key_path } => {
            let obj = read_json(&file)?;
            let target = if let Some(ref path) = key_path {
                jsonpath::jget(&obj, path)
                    .ok_or_else(|| anyhow::anyhow!("Key not found: {}", path))?
            } else {
                obj
            };
            match target {
                Value::Object(map) => {
                    let mut keys: Vec<&String> = map.keys().collect();
                    keys.sort();
                    for k in keys {
                        println!("{}", k);
                    }
                }
                _ => return Err(anyhow::anyhow!("Target is not an object")),
            }
        }

        Cmd::Fmt { file } => {
            let obj = read_json(&file)?;
            let out = serde_json::to_string_pretty(&obj)?;
            write_output(cli.output.as_ref(), &out)?;
        }

        Cmd::Diff { file_a, file_b } => {
            let a = read_json(&file_a)?;
            let b = read_json(&file_b)?;
            print_diff(&a, &b, "");
        }
    }
    Ok(())
}

fn print_diff(a: &Value, b: &Value, prefix: &str) {
    match (a, b) {
        (Value::Object(ma), Value::Object(mb)) => {
            let mut keys: std::collections::HashSet<&String> =
                ma.keys().chain(mb.keys()).collect();
            let mut sorted: Vec<&&String> = keys.iter().collect();
            sorted.sort();
            for key in sorted {
                let full_key = if prefix.is_empty() {
                    key.to_string()
                } else {
                    format!("{}.{}", prefix, key)
                };
                match (ma.get(*key), mb.get(*key)) {
                    (Some(va), Some(vb)) => {
                        if va == vb {
                            // same — skip
                        } else if va.is_object() && vb.is_object() {
                            print_diff(va, vb, &full_key);
                        } else {
                            println!(
                                "{}",
                                format!(
                                    "~ {}: {} → {}",
                                    full_key,
                                    json_inline(va),
                                    json_inline(vb)
                                )
                                .yellow()
                            );
                        }
                    }
                    (Some(va), None) => {
                        println!(
                            "{}",
                            format!("- {}: {}", full_key, json_inline(va)).red()
                        );
                    }
                    (None, Some(vb)) => {
                        println!(
                            "{}",
                            format!("+ {}: {}", full_key, json_inline(vb)).green()
                        );
                    }
                    (None, None) => {}
                }
            }
        }
        _ => {
            if a != b {
                println!(
                    "{}",
                    format!("~ {}: {} → {}", prefix, json_inline(a), json_inline(b)).yellow()
                );
            }
        }
    }
}

fn json_inline(v: &Value) -> String {
    serde_json::to_string(v).unwrap_or_else(|_| v.to_string())
}
