use anyhow::Result;
use clap::Parser;
use common::{envparse, output};
use serde_json::Value;
use std::path::PathBuf;

#[derive(Parser)]
#[command(name = "csv-json", about = "Convert between CSV and JSON")]
struct Cli {
    /// Input file path, or - for stdin
    input: String,
    /// Write output to file instead of stdout
    #[arg(short, long)]
    output: Option<PathBuf>,
    /// Convert JSON → CSV (default: CSV → JSON)
    #[arg(long = "to-csv")]
    to_csv: bool,
    /// CSV field delimiter
    #[arg(long, default_value = ",")]
    delimiter: String,
    /// Apply type inference to CSV values
    #[arg(long)]
    infer: bool,
    /// Pretty-print JSON output
    #[arg(long)]
    pretty: bool,
}

fn main() {
    let cli = Cli::parse();
    if let Err(e) = run(&cli) {
        output::error(&e.to_string());
        std::process::exit(1);
    }
}

fn run(cli: &Cli) -> Result<()> {
    let delim = cli.delimiter.chars().next().unwrap_or(',') as u8;

    if cli.to_csv {
        json_to_csv(cli, delim)
    } else {
        csv_to_json(cli, delim)
    }
}

fn read_input(input: &str) -> Result<String> {
    if input == "-" {
        use std::io::Read;
        let mut s = String::new();
        std::io::stdin().read_to_string(&mut s)?;
        Ok(s)
    } else {
        std::fs::read_to_string(input)
            .map_err(|_| anyhow::anyhow!("Cannot read: {}", input))
    }
}

fn write_output(cli: &Cli, data: &str) -> Result<()> {
    if let Some(p) = &cli.output {
        std::fs::write(p, data)
            .map_err(|e| anyhow::anyhow!("Cannot write {}: {e}", p.display()))?;
        output::success(&format!("Written to {}", p.display()));
    } else {
        println!("{}", data);
    }
    Ok(())
}

fn csv_to_json(cli: &Cli, delim: u8) -> Result<()> {
    let reader: Box<dyn std::io::Read> = if cli.input == "-" {
        Box::new(std::io::stdin())
    } else {
        Box::new(
            std::fs::File::open(&cli.input)
                .map_err(|_| anyhow::anyhow!("Cannot read: {}", cli.input))?,
        )
    };

    let mut rdr = csv::ReaderBuilder::new()
        .delimiter(delim)
        .flexible(true)
        .quoting(true)
        .from_reader(reader);

    let headers: Vec<String> = rdr
        .headers()
        .map_err(|e| anyhow::anyhow!("Cannot read CSV header: {e}"))?
        .iter()
        .map(|s| s.to_string())
        .collect();

    let mut records = Vec::new();
    for result in rdr.records() {
        let record = result?;
        let mut map = serde_json::Map::new();
        for (i, h) in headers.iter().enumerate() {
            let cell = record.get(i).unwrap_or("").to_string();
            let val = if cli.infer {
                envparse::infer_type(&cell)
            } else {
                Value::String(cell)
            };
            map.insert(h.clone(), val);
        }
        records.push(Value::Object(map));
    }

    let json_str = if cli.pretty {
        serde_json::to_string_pretty(&records)?
    } else {
        serde_json::to_string(&records)?
    };

    write_output(cli, &json_str)
}

fn json_to_csv(cli: &Cli, delim: u8) -> Result<()> {
    let text = read_input(&cli.input)?;
    let arr: Vec<serde_json::Map<String, Value>> = serde_json::from_str(&text)
        .map_err(|e| anyhow::anyhow!("Invalid JSON: {e}"))?;

    let mut headers: Vec<String> = Vec::new();
    for rec in &arr {
        for k in rec.keys() {
            if !headers.contains(k) {
                headers.push(k.clone());
            }
        }
    }

    let mut buf = Vec::new();
    {
        let mut wtr = csv::WriterBuilder::new()
            .delimiter(delim)
            .from_writer(&mut buf);

        wtr.write_record(&headers)?;
        for rec in &arr {
            let row: Vec<String> = headers
                .iter()
                .map(|h| match rec.get(h) {
                    None => String::new(),
                    Some(Value::String(s)) => s.clone(),
                    Some(v) => v.to_string(),
                })
                .collect();
            wtr.write_record(&row)?;
        }
        wtr.flush()?;
    }

    let csv_str = String::from_utf8(buf)?;
    write_output(cli, &csv_str)
}
