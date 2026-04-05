use anyhow::Result;
use clap::Parser;
use common::{envparse, jsonpath, output};
use serde_json::{Map, Value};
use std::path::PathBuf;

#[derive(Parser)]
#[command(name = "config-convert", about = "Convert .env or .properties to JSON", disable_help_flag = false)]
struct Cli {
    /// Input file (.env or .properties)
    input: PathBuf,
    /// Write output to file instead of stdout
    #[arg(short, long)]
    output: Option<PathBuf>,
    /// Flat output (don't nest dotted keys)
    #[arg(short, long)]
    flat: bool,
    /// Include comments as __comments__ array
    #[arg(short, long)]
    comments: bool,
    /// Keep all values as strings (disable type inference)
    #[arg(long = "no-infer")]
    no_infer: bool,
    /// Override detected Spring profile name
    #[arg(short, long)]
    profile: Option<String>,
}

fn main() {
    let cli = Cli::parse();
    if let Err(e) = run(&cli) {
        output::error(&e.to_string());
        std::process::exit(1);
    }
}

fn run(cli: &Cli) -> Result<()> {
    let text = std::fs::read_to_string(&cli.input)
        .map_err(|_| anyhow::anyhow!("Cannot read file: {}", cli.input.display()))?;

    let filename = cli
        .input
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("");

    let (entries, comments_list, profile) = if filename.ends_with(".properties") {
        let (e, c, p) = envparse::parse_properties(&text, filename);
        (e, c, p)
    } else {
        let (e, c) = envparse::parse_env(&text);
        (e, c, String::new())
    };

    let profile = cli.profile.clone().unwrap_or(profile);

    let mut obj: Value = Value::Object(Map::new());

    for entry in &entries {
        let val = if cli.no_infer {
            Value::String(entry.value.clone())
        } else {
            envparse::infer_type(&entry.value)
        };

        if cli.flat {
            if let Value::Object(ref mut map) = obj {
                map.insert(entry.key.clone(), val);
            }
        } else {
            jsonpath::jset(&mut obj, &entry.key, val);
        }
    }

    if cli.comments && !comments_list.is_empty() {
        let arr = Value::Array(
            comments_list
                .iter()
                .map(|c| Value::String(c.clone()))
                .collect(),
        );
        if let Value::Object(ref mut map) = obj {
            map.insert("__comments__".to_string(), arr);
        }
    }

    if !profile.is_empty() {
        if let Value::Object(ref mut map) = obj {
            map.insert("__profile__".to_string(), Value::String(profile));
        }
    }

    let json = serde_json::to_string_pretty(&obj)?;

    if let Some(out_path) = &cli.output {
        std::fs::write(out_path, &json)
            .map_err(|e| anyhow::anyhow!("Cannot write {}: {e}", out_path.display()))?;
        output::success(&format!("Written to {}", out_path.display()));
    } else {
        println!("{}", json);
    }

    Ok(())
}
