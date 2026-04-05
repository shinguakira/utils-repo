#!/usr/bin/env node
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { PDFDocument } from 'pdf-lib';
import { makeProgram } from './lib/args.mjs';
import { info, success, warn, error } from './lib/output.mjs';
import { parseSize, ensureDir } from './lib/fs-utils.mjs';

// ---------------------------------------------------------------------------
// Page range parsing
// ---------------------------------------------------------------------------

/**
 * Parse "1-5,6-10,11" into [[1,5],[6,10],[11,11]] (1-indexed, inclusive).
 */
function parseRanges(str, totalPages) {
  return str.split(',').map(part => {
    part = part.trim();
    const m = part.match(/^(\d+)(?:-(\d+))?$/);
    if (!m) throw new Error(`Invalid page range: "${part}"`);
    const start = parseInt(m[1], 10);
    const end   = m[2] ? parseInt(m[2], 10) : start;
    if (start < 1 || end < start || end > totalPages) {
      throw new Error(`Range "${part}" is out of bounds (PDF has ${totalPages} pages)`);
    }
    return [start, end];
  });
}

// ---------------------------------------------------------------------------
// Build one output PDF from a list of 1-indexed page numbers
// ---------------------------------------------------------------------------

async function buildChunk(srcDoc, pageNumbers) {
  const dst = await PDFDocument.create();
  const indices = pageNumbers.map(n => n - 1); // 0-indexed
  const copied = await dst.copyPages(srcDoc, indices);
  for (const page of copied) dst.addPage(page);
  return dst.save();
}

// ---------------------------------------------------------------------------
// Output filename helper
// ---------------------------------------------------------------------------

function chunkName(outDir, prefix, index, total) {
  const pad = Math.max(3, String(total).length);
  const n   = String(index).padStart(pad, '0');
  return path.join(outDir, `${prefix}-${n}.pdf`);
}

// ---------------------------------------------------------------------------
// Split modes
// ---------------------------------------------------------------------------

async function splitByRanges(srcDoc, ranges, outDir, prefix) {
  const files = [];
  for (let i = 0; i < ranges.length; i++) {
    const [start, end] = ranges[i];
    const pages = [];
    for (let p = start; p <= end; p++) pages.push(p);
    const bytes = await buildChunk(srcDoc, pages);
    const outPath = chunkName(outDir, prefix, i + 1, ranges.length);
    await fs.writeFile(outPath, bytes);
    files.push(outPath);
    info(`Wrote ${outPath} (pages ${start}–${end})`);
  }
  return files;
}

async function splitByMaxSize(srcDoc, targetBytes, outDir, prefix) {
  const totalPages = srcDoc.getPageCount();
  const files = [];
  let pagePtr = 1; // 1-indexed, current start of next chunk
  let chunkIndex = 0;

  while (pagePtr <= totalPages) {
    // Binary search: find the largest chunkEnd such that [pagePtr..chunkEnd] fits in targetBytes.
    // Reduces worst-case from O(n) to O(log n) buildChunk calls per chunk.
    let lo = pagePtr;
    let hi = totalPages;
    let lastFitBytes = null;
    let lastFitEnd   = pagePtr - 1;

    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      const pages = [];
      for (let p = pagePtr; p <= mid; p++) pages.push(p);
      const bytes = await buildChunk(srcDoc, pages);
      if (bytes.byteLength <= targetBytes) {
        lo = mid;
        lastFitBytes = bytes; // cache — may be reused as final chunk
        lastFitEnd   = mid;
      } else {
        hi = mid - 1;
      }
    }

    // lo is now the last page that fits (or pagePtr if nothing fits).
    // Reuse cached bytes if the last successful probe matches lo; otherwise build once.
    let bytes;
    if (lastFitEnd === lo && lastFitBytes !== null) {
      bytes = lastFitBytes;
    } else {
      const pages = [];
      for (let p = pagePtr; p <= lo; p++) pages.push(p);
      bytes = await buildChunk(srcDoc, pages);
    }

    if (bytes.byteLength > targetBytes) {
      warn(`Page ${pagePtr} alone (${formatBytes(bytes.byteLength)}) exceeds target size ${formatBytes(targetBytes)} — emitting anyway.`);
    }
    const outPath = chunkName(outDir, prefix, ++chunkIndex, 999);
    await fs.writeFile(outPath, bytes);
    files.push(outPath);
    info(`Wrote ${outPath} (pages ${pagePtr}–${lo}, ${formatBytes(bytes.byteLength)})`);
    pagePtr = lo + 1;
  }

  return files;
}

function formatBytes(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 ** 2).toFixed(2)} MB`;
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

const program = makeProgram('pdf-split', 'Split a PDF by page ranges, count, or max file size');

program
  .argument('<input>', 'Input PDF file')
  .option('--pages <ranges>',      'Comma-separated page ranges, e.g. "1-5,6-10"')
  .option('--per-file <n>',        'Split every N pages into a new file', (v) => parseInt(v, 10))
  .option('--max-size <size>',     'Maximum output file size, e.g. "10mb"')
  .option('-o, --output-dir <dir>','Output directory (default: same as input)')
  .option('-p, --prefix <name>',   'Output filename prefix (default: input basename without ext)');

async function run(opts, args) {
  const inputPath = args[0];
  if (!inputPath) throw new Error('Missing required argument: <input>');

  // Validate split mode
  const modes = [opts.pages, opts.perFile, opts.maxSize].filter(Boolean);
  if (modes.length === 0) throw new Error('Specify one split mode: --pages, --per-file, or --max-size');
  if (modes.length > 1)   throw new Error('Only one split mode may be used at a time');

  // Load PDF
  let inputBytes;
  try {
    inputBytes = await fs.readFile(inputPath);
  } catch {
    throw new Error(`Cannot read file: ${inputPath}`);
  }
  const srcDoc = await PDFDocument.load(inputBytes);
  const totalPages = srcDoc.getPageCount();
  info(`Loaded "${path.basename(inputPath)}" — ${totalPages} page(s)`);

  // Output dir + prefix
  const outDir = opts.outputDir ?? path.dirname(inputPath);
  await ensureDir(outDir);
  const prefix = opts.prefix ?? path.basename(inputPath, path.extname(inputPath));

  let files;

  if (opts.pages) {
    const ranges = parseRanges(opts.pages, totalPages);
    files = await splitByRanges(srcDoc, ranges, outDir, prefix);

  } else if (opts.perFile) {
    const n = opts.perFile;
    if (n < 1) throw new Error('--per-file must be >= 1');
    const ranges = [];
    for (let s = 1; s <= totalPages; s += n) {
      ranges.push([s, Math.min(s + n - 1, totalPages)]);
    }
    files = await splitByRanges(srcDoc, ranges, outDir, prefix);

  } else {
    const targetBytes = parseSize(opts.maxSize);
    files = await splitByMaxSize(srcDoc, targetBytes, outDir, prefix);
  }

  success(`Done — ${files.length} file(s) written to "${outDir}"`);
}

(async () => {
  try {
    program.parse(process.argv);
    await run(program.opts(), program.args);
  } catch (err) {
    if (err.code === 'commander.helpDisplayed') process.exit(0);
    if (err.code?.startsWith('commander.')) process.exit(1);
    error(err.message);
    if (process.env.DEBUG) console.error(err.stack);
    process.exit(1);
  }
})();
