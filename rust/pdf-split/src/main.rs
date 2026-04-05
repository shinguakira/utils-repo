use anyhow::Result;
use clap::Parser;
use common::{fsutil, output};
use lopdf::Document;
use std::path::{Path, PathBuf};

#[derive(Parser)]
#[command(name = "pdf-split", about = "Split a PDF by page ranges, count, or max file size")]
struct Cli {
    /// Input PDF file
    input: PathBuf,
    /// Comma-separated page ranges, e.g. "1-5,6-10"
    #[arg(long)]
    pages: Option<String>,
    /// Split every N pages into a new file
    #[arg(long, default_value_t = 0)]
    per_file: u32,
    /// Maximum output file size, e.g. "10mb"
    #[arg(long)]
    max_size: Option<String>,
    /// Output directory (default: same as input)
    #[arg(short, long)]
    output_dir: Option<PathBuf>,
    /// Output filename prefix (default: input basename without ext)
    #[arg(short, long)]
    prefix: Option<String>,
}

fn main() {
    let cli = Cli::parse();
    if let Err(e) = run(&cli) {
        output::error(&e.to_string());
        std::process::exit(1);
    }
}

fn run(cli: &Cli) -> Result<()> {
    let modes = cli.pages.is_some() as u8
        + (cli.per_file > 0) as u8
        + cli.max_size.is_some() as u8;
    if modes == 0 {
        return Err(anyhow::anyhow!(
            "Specify one split mode: --pages, --per-file, or --max-size"
        ));
    }
    if modes > 1 {
        return Err(anyhow::anyhow!(
            "Only one split mode may be used at a time"
        ));
    }

    if !cli.input.exists() {
        return Err(anyhow::anyhow!(
            "Cannot read file: {}",
            cli.input.display()
        ));
    }

    let doc = Document::load(&cli.input)
        .map_err(|e| anyhow::anyhow!("Cannot parse PDF: {e}"))?;
    let total_pages = doc.get_pages().len() as u32;

    output::info(&format!(
        "Loaded {:?} — {} page(s)",
        cli.input.file_name().unwrap_or_default(),
        total_pages
    ));

    let out_dir = cli
        .output_dir
        .clone()
        .unwrap_or_else(|| cli.input.parent().unwrap_or(Path::new(".")).to_path_buf());
    fsutil::ensure_dir(&out_dir)?;

    let pfx = cli.prefix.clone().unwrap_or_else(|| {
        cli.input
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("output")
            .to_string()
    });

    let input_path = cli.input.to_str().ok_or_else(|| anyhow::anyhow!("Invalid path"))?;

    if let Some(pages_str) = &cli.pages {
        let ranges = parse_ranges(pages_str, total_pages)?;
        let n = ranges.len();
        for (i, (start, end)) in ranges.iter().enumerate() {
            let pages: Vec<u32> = (*start..=*end).collect();
            let out_path = chunk_name(&out_dir, &pfx, i + 1, n);
            extract_pages(input_path, &pages, &out_path)?;
            output::info(&format!(
                "Wrote {} (pages {}–{})",
                out_path.display(),
                start,
                end
            ));
        }
        output::success(&format!("Done — {} file(s) written to {:?}", n, out_dir));
    } else if cli.per_file > 0 {
        let n_chunks = ((total_pages + cli.per_file - 1) / cli.per_file) as usize;
        let mut chunk_idx = 0;
        let mut s = 1u32;
        while s <= total_pages {
            let e = (s + cli.per_file - 1).min(total_pages);
            chunk_idx += 1;
            let pages: Vec<u32> = (s..=e).collect();
            let out_path = chunk_name(&out_dir, &pfx, chunk_idx, n_chunks);
            extract_pages(input_path, &pages, &out_path)?;
            output::info(&format!(
                "Wrote {} (pages {}–{})",
                out_path.display(),
                s,
                e
            ));
            s = e + 1;
        }
        output::success(&format!(
            "Done — {} file(s) written to {:?}",
            chunk_idx, out_dir
        ));
    } else if let Some(max_size_str) = &cli.max_size {
        let target_bytes = fsutil::parse_size(max_size_str)?;
        let files = split_by_max_size(input_path, target_bytes, total_pages, &out_dir, &pfx)?;
        output::success(&format!(
            "Done — {} file(s) written to {:?}",
            files,
            out_dir
        ));
    }

    Ok(())
}

fn parse_ranges(s: &str, total_pages: u32) -> Result<Vec<(u32, u32)>> {
    let mut ranges = Vec::new();
    for part in s.split(',') {
        let part = part.trim();
        if let Some(dash) = part.find('-') {
            let start: u32 = part[..dash]
                .trim()
                .parse()
                .map_err(|_| anyhow::anyhow!("Invalid page range: {:?}", part))?;
            let end: u32 = part[dash + 1..]
                .trim()
                .parse()
                .map_err(|_| anyhow::anyhow!("Invalid page range: {:?}", part))?;
            if start < 1 || end < start || end > total_pages {
                return Err(anyhow::anyhow!(
                    "Range {:?} is out of bounds (PDF has {} pages)",
                    part,
                    total_pages
                ));
            }
            ranges.push((start, end));
        } else {
            let n: u32 = part
                .parse()
                .map_err(|_| anyhow::anyhow!("Invalid page range: {:?}", part))?;
            if n < 1 || n > total_pages {
                return Err(anyhow::anyhow!(
                    "Range {:?} is out of bounds (PDF has {} pages)",
                    part,
                    total_pages
                ));
            }
            ranges.push((n, n));
        }
    }
    Ok(ranges)
}

fn chunk_name(dir: &Path, pfx: &str, index: usize, total: usize) -> PathBuf {
    let pad = 3.max(total.to_string().len());
    dir.join(format!("{}-{:0>pad$}.pdf", pfx, index, pad = pad))
}

fn extract_pages(input_path: &str, pages: &[u32], out_path: &Path) -> Result<()> {
    let mut doc = Document::load(input_path)
        .map_err(|e| anyhow::anyhow!("Cannot parse PDF: {e}"))?;
    let total = doc.get_pages().len() as u32;
    let to_delete: Vec<u32> = (1..=total).filter(|p| !pages.contains(p)).collect();
    doc.delete_pages(&to_delete);
    doc.save(out_path)
        .map_err(|e| anyhow::anyhow!("Cannot write {}: {e}", out_path.display()))?;
    Ok(())
}

fn split_by_max_size(
    input_path: &str,
    target_bytes: u64,
    total_pages: u32,
    out_dir: &Path,
    pfx: &str,
) -> Result<usize> {
    let mut page_ptr = 1u32;
    let mut chunk_index = 0usize;

    while page_ptr <= total_pages {
        let mut chunk_end = total_pages;

        loop {
            let pages: Vec<u32> = (page_ptr..=chunk_end).collect();
            let size = measure_pages(input_path, &pages)?;

            if size <= target_bytes || chunk_end == page_ptr {
                if size > target_bytes {
                    output::warn(&format!(
                        "Page {} alone ({} B) exceeds target {} B — emitting anyway.",
                        page_ptr, size, target_bytes
                    ));
                }
                chunk_index += 1;
                let out_path = chunk_name(out_dir, pfx, chunk_index, 999);
                extract_pages(input_path, &pages, &out_path)?;
                output::info(&format!(
                    "Wrote {} (pages {}–{}, {} B)",
                    out_path.display(),
                    page_ptr,
                    chunk_end,
                    size
                ));
                page_ptr = chunk_end + 1;
                break;
            }
            chunk_end -= 1;
        }
    }

    Ok(chunk_index)
}

fn measure_pages(input_path: &str, pages: &[u32]) -> Result<u64> {
    let tmp = std::env::temp_dir().join(format!(
        "pdfsplit-{}-{}.pdf",
        std::process::id(),
        pages[0]
    ));
    extract_pages(input_path, pages, &tmp)?;
    let size = std::fs::metadata(&tmp)?.len();
    let _ = std::fs::remove_file(&tmp);
    Ok(size)
}
