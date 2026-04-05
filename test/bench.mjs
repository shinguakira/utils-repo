#!/usr/bin/env node
/**
 * test/bench.mjs — JS vs Go vs Rust performance comparison
 *
 * Usage (from repo root):
 *   node test/bench.mjs
 *   node test/bench.mjs --runs 3 --report test/bench-result.md
 *   node test/bench.mjs --iterations 50
 *   node test/bench.mjs -v          # also print min/max per tool
 *
 * Automatically builds Go and Rust binaries if they are missing.
 */

import { spawnSync } from 'node:child_process';
import { promises as fs } from 'node:fs';
import { mkdirSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';

// ── Paths ──────────────────────────────────────────────────────────────────────
const __dir    = path.dirname(fileURLToPath(import.meta.url));
const ROOT     = path.resolve(__dir, '..');
const JS_DIR   = path.join(ROOT, 'js');
const DIST_DIR = path.join(JS_DIR, 'dist');
const GO_DIR   = path.join(ROOT, 'go');
const BIN      = path.join(GO_DIR, 'bin');
const RUST_DIR = path.join(ROOT, 'rust');
const RUST_BIN = path.join(RUST_DIR, 'target', 'release');
const IS_WIN   = process.platform === 'win32';
const EXT      = IS_WIN ? '.exe' : '';
const NODE     = process.execPath;
const ESBUILD  = path.join(JS_DIR, 'node_modules', '.bin', IS_WIN ? 'esbuild.cmd' : 'esbuild');

// ── CLI flags ──────────────────────────────────────────────────────────────────
const argv     = process.argv.slice(2);
const VERBOSE  = argv.includes('-v') || argv.includes('--verbose');
const iIdx     = argv.indexOf('--iterations');
const ITERS    = iIdx >= 0 ? parseInt(argv[iIdx + 1], 10) : 30;
const rIdx     = argv.indexOf('--runs');
const RUNS     = rIdx >= 0 ? parseInt(argv[rIdx + 1], 10) : 1;
const oIdx     = argv.indexOf('--report');
const REPORT   = oIdx >= 0 ? argv[oIdx + 1] : null;
const WARMUP   = Math.min(3, Math.floor(ITERS / 5));
const MEASURED = ITERS - WARMUP;

// ── Ensure bundled JS binaries ────────────────────────────────────────────────
function ensureBundledBinaries() {
  const tools = ['config-convert','csv-json','dedup','env-diff','json-tool','pdf-split','rename'];
  const missing = tools.filter(t => !existsSync(path.join(DIST_DIR, t + '.cjs')));
  if (missing.length === 0) return;
  process.stderr.write(`Bundling JS tools with esbuild (missing: ${missing.join(', ')})...\n`);
  mkdirSync(DIST_DIR, { recursive: true });
  for (const tool of missing) {
    const r = spawnSync(ESBUILD, [
      `${tool}.mjs`, '--bundle', '--platform=node', '--format=cjs',
      `--outfile=${path.join(DIST_DIR, tool + '.cjs')}`,
    ], { cwd: JS_DIR, stdio: 'inherit' });
    if (r.status !== 0) { process.stderr.write(`esbuild ${tool} failed\n`); process.exit(1); }
  }
}

// ── Ensure Go binaries ─────────────────────────────────────────────────────────
const GO_EXE = IS_WIN ? 'C:\\Program Files\\Go\\bin\\go.exe' : 'go';

function ensureGoBinaries() {
  const tools = ['config-convert','csv-json','env-diff','json-tool','pdf-split','dedup','rename'];
  const missing = tools.filter(t => !existsSync(path.join(BIN, t + EXT)));
  if (missing.length === 0) return;
  process.stderr.write(`Building Go binaries (missing: ${missing.join(', ')})...\n`);
  mkdirSync(BIN, { recursive: true });
  for (const tool of missing) {
    process.stderr.write(`  building ${tool}...\n`);
    const out = path.join(BIN, tool + EXT);
    const r = spawnSync(GO_EXE, ['build', '-o', out, `./cmd/${tool}`], {
      cwd: GO_DIR, stdio: 'inherit',
      env: { ...process.env, GOROOT: 'C:\\Program Files\\Go' },
    });
    if (r.status !== 0) { process.stderr.write(`go build ${tool} failed\n`); process.exit(1); }
  }
}

// ── Ensure Rust binaries ───────────────────────────────────────────────────────
const CARGO = IS_WIN
  ? path.join(process.env.USERPROFILE ?? process.env.HOME ?? '', '.cargo', 'bin', 'cargo.exe')
  : 'cargo';

function ensureRustBinaries() {
  const tools = ['config-convert','csv-json','env-diff','json-tool','pdf-split','dedup','rename'];
  const missing = tools.filter(t => !existsSync(path.join(RUST_BIN, t + EXT)));
  if (missing.length === 0) return;
  process.stderr.write('Building Rust binaries (cargo build --release)...\n');
  const r = spawnSync(CARGO, ['build', '--release'], { cwd: RUST_DIR, stdio: 'inherit' });
  if (r.status !== 0) { process.stderr.write('cargo build --release failed\n'); process.exit(1); }
}

// ── Fixture generation ─────────────────────────────────────────────────────────
function genLargeEnv(n) {
  const lines = [];
  for (let i = 0; i < n; i++) lines.push(`VAR_${String(i).padStart(3, '0')}=value_string_${i}`);
  lines.push('DEBUG=true', 'PORT=8080', 'RATIO=3.14', 'TIMEOUT=30');
  return lines.join('\n') + '\n';
}

function genEnvPair(shared, changed) {
  const base = [];
  for (let i = 0; i < shared; i++) base.push(`SHARED_${i}=same_${i}`);
  const ca = [], cb = [];
  for (let i = 0; i < changed; i++) { ca.push(`DELTA_${i}=old_${i}`); cb.push(`DELTA_${i}=new_${i}`); }
  return {
    a: [...base, ...ca, 'ONLY_A=present'].join('\n') + '\n',
    b: [...base, ...cb, 'ONLY_B=present'].join('\n') + '\n',
  };
}

function genCsv(rows, cols) {
  const hdr = Array.from({ length: cols }, (_, i) => `field_${i}`);
  const body = [];
  for (let r = 0; r < rows; r++)
    body.push(Array.from({ length: cols }, (_, c) => `r${r}c${c}`).join(','));
  return [hdr.join(','), ...body].join('\n') + '\n';
}

function genJson(keys) {
  const obj = {};
  for (let i = 0; i < keys; i++) obj[`key_${String(i).padStart(3,'0')}`] = `val_${i}`;
  obj.meta = { created: '2025-01-01', version: '1.0', nested: { deep: true } };
  return JSON.stringify(obj, null, 2);
}

function genPatch(keys) {
  const obj = {};
  for (let i = 0; i < keys; i++) obj[`key_${String(i).padStart(3,'0')}`] = `patched_${i}`;
  obj.added_key = 'new_value';
  return JSON.stringify(obj, null, 2);
}

async function genPdf(outPath, pages) {
  const _req = createRequire(import.meta.url);
  const { PDFDocument, StandardFonts, rgb } = _req(
    path.join(ROOT, 'js', 'node_modules', 'pdf-lib', 'cjs', 'index.js')
  );
  const doc  = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 1; i <= pages; i++) {
    const page = doc.addPage([612, 792]);
    page.drawText(`Page ${i} of ${pages}`, { x: 50, y: 742, size: 20, font, color: rgb(0,0,0) });
  }
  await fs.writeFile(outPath, await doc.save());
}

function genDedupDir(dir, groups, perGroup) {
  mkdirSync(dir, { recursive: true });
  for (let g = 0; g < groups; g++) {
    const content = `GROUP_${g}:${'abcdefghij'.repeat(20)}`;
    for (let f = 0; f < perGroup; f++)
      writeFileSync(path.join(dir, `dup_g${g}_f${f}.txt`), content);
  }
}

function genRenameDir(dir, count) {
  mkdirSync(dir, { recursive: true });
  for (let i = 0; i < count; i++)
    writeFileSync(path.join(dir, `file_${String(i).padStart(3,'0')}_UPPER_name.txt`), 'x');
}

// ── Timing ─────────────────────────────────────────────────────────────────────
function timed(exe, args) {
  const t0 = performance.now();
  const r = spawnSync(exe, args, {
    env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0' },
    maxBuffer: 20 * 1024 * 1024,
  });
  return { ms: performance.now() - t0, status: r.status ?? 1, stderr: (r.stderr ?? '').toString() };
}

function median(arr) {
  const s = [...arr].sort((a, b) => a - b);
  return s.length % 2 === 1 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
}

// ── Console table (JS | BJS | Go | Rust | BJS/JS | BJS/Go | BJS/Rust) ─────────
const COL_OP  = 34;
const COL_VAL = 8;

function printRow(op, jsMs, bjsMs, goMs, rustMs) {
  const bjsJs   = jsMs  / bjsMs;
  const bjsGo   = goMs  / bjsMs;
  const bjsRust = rustMs / bjsMs;
  console.log(
    `  ${op.padEnd(COL_OP)} ` +
    `${jsMs.toFixed(1).padStart(COL_VAL)} ms  ` +
    `${bjsMs.toFixed(1).padStart(COL_VAL)} ms  ` +
    `${goMs.toFixed(1).padStart(COL_VAL)} ms  ` +
    `${rustMs.toFixed(1).padStart(COL_VAL)} ms  ` +
    `${(bjsJs.toFixed(1)   + 'x').padStart(7)}  ` +
    `${(bjsGo.toFixed(2)   + 'x').padStart(7)}  ` +
    `${(bjsRust.toFixed(2) + 'x').padStart(8)}`
  );
}

function printSep() {
  console.log('  ' + '─'.repeat(COL_OP + COL_VAL * 4 + 48));
}

// ── Core benchmark for one operation ──────────────────────────────────────────
/**
 * @param {string}        label
 * @param {string}        jsBin      script filename in JS_DIR (e.g. 'config-convert.mjs')
 * @param {(i)=>string[]} jsArgsFn
 * @param {string}        bjsBin     bundled CJS filename in DIST_DIR (without .cjs)
 * @param {(i)=>string[]} bjsArgsFn
 * @param {string}        goBin      binary name (without ext)
 * @param {(i)=>string[]} goArgsFn
 * @param {string}        rustBin    binary name (without ext)
 * @param {(i)=>string[]} rustArgsFn
 * @returns {{ label, jsMs, bjsMs, goMs, rustMs, bjsVsJs, bjsVsGo, bjsVsRust, ... }}
 */
function benchOne(label, jsBin, jsArgsFn, bjsBin, bjsArgsFn, goBin, goArgsFn, rustBin, rustArgsFn) {
  const jsTimes = [], bjsTimes = [], goTimes = [], rustTimes = [];

  for (let i = 0; i < ITERS; i++) {
    const r = timed(NODE, [path.join(JS_DIR, jsBin), ...jsArgsFn(i)]);
    if (r.status !== 0) {
      process.stderr.write(`JS ${label} failed at iter ${i}: ${r.stderr.slice(0,300)}\n`);
      process.exit(1);
    }
    if (i >= WARMUP) jsTimes.push(r.ms);
  }

  for (let i = 0; i < ITERS; i++) {
    const r = timed(NODE, [path.join(DIST_DIR, bjsBin + '.cjs'), ...bjsArgsFn(i)]);
    if (r.status !== 0) {
      process.stderr.write(`BJS ${label} failed at iter ${i}: ${r.stderr.slice(0,300)}\n`);
      process.exit(1);
    }
    if (i >= WARMUP) bjsTimes.push(r.ms);
  }

  for (let i = 0; i < ITERS; i++) {
    const r = timed(path.join(BIN, goBin + EXT), goArgsFn(i));
    if (r.status !== 0) {
      process.stderr.write(`Go ${label} failed at iter ${i}: ${r.stderr.slice(0,300)}\n`);
      process.exit(1);
    }
    if (i >= WARMUP) goTimes.push(r.ms);
  }

  for (let i = 0; i < ITERS; i++) {
    const r = timed(path.join(RUST_BIN, rustBin + EXT), rustArgsFn(i));
    if (r.status !== 0) {
      process.stderr.write(`Rust ${label} failed at iter ${i}: ${r.stderr.slice(0,300)}\n`);
      process.exit(1);
    }
    if (i >= WARMUP) rustTimes.push(r.ms);
  }

  const jsMs   = median(jsTimes);
  const bjsMs  = median(bjsTimes);
  const goMs   = median(goTimes);
  const rustMs = median(rustTimes);

  if (VERBOSE) {
    process.stderr.write(
      `    JS   min=${Math.min(...jsTimes).toFixed(1)} max=${Math.max(...jsTimes).toFixed(1)}\n` +
      `    BJS  min=${Math.min(...bjsTimes).toFixed(1)} max=${Math.max(...bjsTimes).toFixed(1)}\n` +
      `    Go   min=${Math.min(...goTimes).toFixed(1)} max=${Math.max(...goTimes).toFixed(1)}\n` +
      `    Rust min=${Math.min(...rustTimes).toFixed(1)} max=${Math.max(...rustTimes).toFixed(1)}\n`
    );
  }
  return {
    label, jsMs, bjsMs, goMs, rustMs,
    bjsVsJs: jsMs / bjsMs, bjsVsGo: goMs / bjsMs, bjsVsRust: rustMs / bjsMs,
    jsTimes, bjsTimes, goTimes, rustTimes,
  };
}

// ── Run all 8 benchmarks once ──────────────────────────────────────────────────
async function runAllBenchmarks(tmp, runIdx) {
  const pfx      = `r${runIdx}`;
  const envFile  = path.join(tmp, 'large.env');
  const envFileA = path.join(tmp, 'env-a.env');
  const envFileB = path.join(tmp, 'env-b.env');
  const csvFile  = path.join(tmp, 'large.csv');
  const jsonFile = path.join(tmp, 'data.json');
  const patchF   = path.join(tmp, 'patch.json');
  const pdfFile  = path.join(tmp, 'test.pdf');
  const dedupDir = path.join(tmp, 'dedupdir');
  const renameDir= path.join(tmp, 'renamedir');

  const results = [];

  process.stderr.write(`  [1/8] config-convert\n`);
  results.push(benchOne(
    'config-convert (100 vars)',
    'config-convert.mjs', () => [envFile],
    'config-convert',     () => [envFile],
    'config-convert',     () => [envFile],
    'config-convert',     () => [envFile],
  ));

  process.stderr.write(`  [2/8] csv-json\n`);
  results.push(benchOne(
    'csv-json (1 000 rows × 5 cols)',
    'csv-json.mjs', () => [csvFile],
    'csv-json',     () => [csvFile],
    'csv-json',     () => [csvFile],
    'csv-json',     () => [csvFile],
  ));

  process.stderr.write(`  [3/8] env-diff\n`);
  results.push(benchOne(
    'env-diff (80 shared + 20 changed)',
    'env-diff.mjs', () => [envFileA, envFileB],
    'env-diff',     () => [envFileA, envFileB],
    'env-diff',     () => [envFileA, envFileB],
    'env-diff',     () => [envFileA, envFileB],
  ));

  process.stderr.write(`  [4/8] json-tool fmt\n`);
  results.push(benchOne(
    'json-tool fmt (50 keys)',
    'json-tool.mjs', () => ['fmt', jsonFile],
    'json-tool',     () => ['fmt', jsonFile],
    'json-tool',     () => ['fmt', jsonFile],
    'json-tool',     () => ['fmt', jsonFile],
  ));

  process.stderr.write(`  [5/8] json-tool merge\n`);
  results.push(benchOne(
    'json-tool merge (50 + 25 keys)',
    'json-tool.mjs', () => ['merge', jsonFile, patchF],
    'json-tool',     () => ['merge', jsonFile, patchF],
    'json-tool',     () => ['merge', jsonFile, patchF],
    'json-tool',     () => ['merge', jsonFile, patchF],
  ));

  // pdf-split needs unique output dir per iteration to avoid file-exists conflicts
  process.stderr.write(`  [6/8] pdf-split\n`);
  {
    const jsTimes = [], bjsTimes = [], goTimes = [], rustTimes = [];
    for (let i = 0; i < ITERS; i++) {
      const out = path.join(tmp, `ps-js-${pfx}-${i}`);
      mkdirSync(out, { recursive: true });
      const r = timed(NODE, [path.join(JS_DIR, 'pdf-split.mjs'), pdfFile, '--per-file', '1', '-o', out]);
      if (r.status !== 0) { process.stderr.write(`JS pdf-split failed: ${r.stderr}\n`); process.exit(1); }
      if (i >= WARMUP) jsTimes.push(r.ms);
    }
    for (let i = 0; i < ITERS; i++) {
      const out = path.join(tmp, `ps-bjs-${pfx}-${i}`);
      mkdirSync(out, { recursive: true });
      const r = timed(NODE, [path.join(DIST_DIR, 'pdf-split.cjs'), pdfFile, '--per-file', '1', '-o', out]);
      if (r.status !== 0) { process.stderr.write(`BJS pdf-split failed: ${r.stderr}\n`); process.exit(1); }
      if (i >= WARMUP) bjsTimes.push(r.ms);
    }
    for (let i = 0; i < ITERS; i++) {
      const out = path.join(tmp, `ps-go-${pfx}-${i}`);
      mkdirSync(out, { recursive: true });
      const r = timed(path.join(BIN, 'pdf-split' + EXT), [pdfFile, '--per-file', '1', '-o', out]);
      if (r.status !== 0) { process.stderr.write(`Go pdf-split failed: ${r.stderr}\n`); process.exit(1); }
      if (i >= WARMUP) goTimes.push(r.ms);
    }
    for (let i = 0; i < ITERS; i++) {
      const out = path.join(tmp, `ps-rs-${pfx}-${i}`);
      mkdirSync(out, { recursive: true });
      const r = timed(path.join(RUST_BIN, 'pdf-split' + EXT), [pdfFile, '--per-file', '1', '-o', out]);
      if (r.status !== 0) { process.stderr.write(`Rust pdf-split failed: ${r.stderr}\n`); process.exit(1); }
      if (i >= WARMUP) rustTimes.push(r.ms);
    }
    const jsMs = median(jsTimes), bjsMs = median(bjsTimes), goMs = median(goTimes), rustMs = median(rustTimes);
    if (VERBOSE) {
      process.stderr.write(
        `    JS   min=${Math.min(...jsTimes).toFixed(1)} max=${Math.max(...jsTimes).toFixed(1)}\n` +
        `    BJS  min=${Math.min(...bjsTimes).toFixed(1)} max=${Math.max(...bjsTimes).toFixed(1)}\n` +
        `    Go   min=${Math.min(...goTimes).toFixed(1)} max=${Math.max(...goTimes).toFixed(1)}\n` +
        `    Rust min=${Math.min(...rustTimes).toFixed(1)} max=${Math.max(...rustTimes).toFixed(1)}\n`
      );
    }
    results.push({
      label: 'pdf-split --per-file 1 (5 pages)',
      jsMs, bjsMs, goMs, rustMs,
      bjsVsJs: jsMs / bjsMs, bjsVsGo: goMs / bjsMs, bjsVsRust: rustMs / bjsMs,
      jsTimes, bjsTimes, goTimes, rustTimes,
    });
  }

  process.stderr.write(`  [7/8] dedup\n`);
  results.push(benchOne(
    'dedup list (10 groups × 3 files)',
    'dedup.mjs', () => [dedupDir, '--action', 'list'],
    'dedup',     () => [dedupDir, '--action', 'list'],
    'dedup',     () => [dedupDir, '--action', 'list'],
    'dedup',     () => [dedupDir, '--action', 'list'],
  ));

  process.stderr.write(`  [8/8] rename\n`);
  results.push(benchOne(
    'rename --dry-run --case lower (50)',
    'rename.mjs', () => [renameDir, '--case', 'lower', '-n'],
    'rename',     () => [renameDir, '--case', 'lower', '-n'],
    'rename',     () => [renameDir, '--case', 'lower', '-n'],
    'rename',     () => [renameDir, '--case', 'lower', '-n'],
  ));

  return results;
}

// ── Print a run's table to console ────────────────────────────────────────────
function printRunTable(results) {
  printSep();
  console.log(
    `  ${'Operation'.padEnd(COL_OP)} ` +
    `${'JS median'.padStart(COL_VAL)}     ` +
    `${'BJS median'.padStart(COL_VAL)}    ` +
    `${'Go median'.padStart(COL_VAL)}     ` +
    `${'Rust median'.padStart(COL_VAL)}   ` +
    `BJS/JS   BJS/Go  BJS/Rust`
  );
  printSep();
  for (const r of results) printRow(r.label, r.jsMs, r.bjsMs, r.goMs, r.rustMs);
  printSep();
}

// ── Markdown generation ────────────────────────────────────────────────────────
function mdTable(results) {
  const rows = results.map(r =>
    `| ${r.label} | ${r.jsMs.toFixed(1)} ms | ${r.bjsMs.toFixed(1)} ms | ${r.goMs.toFixed(1)} ms | ${r.rustMs.toFixed(1)} ms | **${r.bjsVsJs.toFixed(1)}x** | **${r.bjsVsGo.toFixed(2)}x** | **${r.bjsVsRust.toFixed(2)}x** |`
  );
  return [
    '| Operation | JS | BJS (bundled) | Go | Rust | BJS/JS | BJS/Go | BJS/Rust |',
    '|---|---:|---:|---:|---:|---:|---:|---:|',
    ...rows,
  ].join('\n');
}

function buildMarkdown(allRunResults, nodeVer) {
  const now   = new Date().toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
  const lines = [];

  lines.push('# JS vs Bundled JS vs Go vs Rust Performance Benchmark Report');
  lines.push('');
  lines.push(`| | |`);
  lines.push(`|---|---|`);
  lines.push(`| **Date** | ${now} |`);
  lines.push(`| **Platform** | ${process.platform} (${os.release()}) |`);
  lines.push(`| **CPU** | ${os.cpus()[0]?.model ?? 'unknown'} × ${os.cpus().length} |`);
  lines.push(`| **Node.js** | ${nodeVer} |`);
  lines.push(`| **Iterations** | ${ITERS} per operation (${WARMUP} warm-up + ${MEASURED} measured, median reported) |`);
  lines.push(`| **Runs** | ${RUNS} |`);
  lines.push('');
  lines.push('Fixtures used:');
  lines.push('- **env**: 100-var `.env` file');
  lines.push('- **CSV**: 1 000 rows × 5 columns');
  lines.push('- **JSON**: 50-key nested object');
  lines.push('- **PDF**: 5-page document (blank pages with page-number text)');
  lines.push('');

  // Per-run sections
  for (let i = 0; i < allRunResults.length; i++) {
    const res = allRunResults[i];
    lines.push(`## Run ${i + 1}`);
    lines.push('');
    lines.push(mdTable(res));
    lines.push('');

    const totalJs   = res.reduce((s, r) => s + r.jsMs,   0);
    const totalBjs  = res.reduce((s, r) => s + r.bjsMs,  0);
    const totalGo   = res.reduce((s, r) => s + r.goMs,   0);
    const totalRust = res.reduce((s, r) => s + r.rustMs, 0);
    const avgBjsJs  = res.reduce((s, r) => s + r.bjsVsJs,  0) / res.length;
    const avgBjsGo  = res.reduce((s, r) => s + r.bjsVsGo,  0) / res.length;
    lines.push(
      `**Total JS**: ${totalJs.toFixed(0)} ms  |  ` +
      `**Total BJS**: ${totalBjs.toFixed(0)} ms  |  ` +
      `**Total Go**: ${totalGo.toFixed(0)} ms  |  ` +
      `**Total Rust**: ${totalRust.toFixed(0)} ms  |  ` +
      `**Avg BJS/JS**: ${avgBjsJs.toFixed(1)}x  |  ` +
      `**Avg BJS/Go**: ${avgBjsGo.toFixed(2)}x`
    );
    lines.push('');
  }

  // Aggregate: per tool, median of medians across runs
  if (allRunResults.length > 1) {
    lines.push('## Aggregate (median across all runs)');
    lines.push('');

    const labels = allRunResults[0].map(r => r.label);
    const aggResults = labels.map(label => {
      const jsMeds   = allRunResults.map(run => run.find(r => r.label === label).jsMs);
      const bjsMeds  = allRunResults.map(run => run.find(r => r.label === label).bjsMs);
      const goMeds   = allRunResults.map(run => run.find(r => r.label === label).goMs);
      const rustMeds = allRunResults.map(run => run.find(r => r.label === label).rustMs);
      const jsMs     = median(jsMeds);
      const bjsMs    = median(bjsMeds);
      const goMs     = median(goMeds);
      const rustMs   = median(rustMeds);
      return {
        label, jsMs, bjsMs, goMs, rustMs,
        bjsVsJs: jsMs / bjsMs, bjsVsGo: goMs / bjsMs, bjsVsRust: rustMs / bjsMs,
      };
    });

    lines.push(mdTable(aggResults));
    lines.push('');

    const totalJs   = aggResults.reduce((s, r) => s + r.jsMs,   0);
    const totalBjs  = aggResults.reduce((s, r) => s + r.bjsMs,  0);
    const totalGo   = aggResults.reduce((s, r) => s + r.goMs,   0);
    const totalRust = aggResults.reduce((s, r) => s + r.rustMs, 0);
    const avgBjsJs  = aggResults.reduce((s, r) => s + r.bjsVsJs,  0) / aggResults.length;
    const avgBjsGo  = aggResults.reduce((s, r) => s + r.bjsVsGo,  0) / aggResults.length;
    const bestBjsJs  = aggResults.reduce((a, b) => b.bjsVsJs > a.bjsVsJs ? b : a);
    const worstBjsJs = aggResults.reduce((a, b) => b.bjsVsJs < a.bjsVsJs ? b : a);

    lines.push(`| Metric | Value |`);
    lines.push(`|---|---|`);
    lines.push(`| Average BJS/JS speedup (bundling gain) | **${avgBjsJs.toFixed(1)}x** |`);
    lines.push(`| Average BJS/Go ratio | **${avgBjsGo.toFixed(2)}x** |`);
    lines.push(`| Best BJS/JS speedup | **${bestBjsJs.bjsVsJs.toFixed(1)}x** — ${bestBjsJs.label} |`);
    lines.push(`| Worst BJS/JS speedup | **${worstBjsJs.bjsVsJs.toFixed(1)}x** — ${worstBjsJs.label} |`);
    lines.push(`| Total JS time (sum) | ${totalJs.toFixed(0)} ms |`);
    lines.push(`| Total BJS time (sum) | ${totalBjs.toFixed(0)} ms |`);
    lines.push(`| Total Go time (sum) | ${totalGo.toFixed(0)} ms |`);
    lines.push(`| Total Rust time (sum) | ${totalRust.toFixed(0)} ms |`);
    lines.push(`| Overall BJS/JS speedup | **${(totalJs / totalBjs).toFixed(1)}x** |`);
    lines.push(`| Overall BJS/Go ratio | **${(totalGo / totalBjs).toFixed(2)}x** |`);
    lines.push(`| Overall BJS/Rust ratio | **${(totalRust / totalBjs).toFixed(2)}x** |`);
    lines.push('');
  }

  lines.push('## Notes');
  lines.push('');
  lines.push('- **JS** = original ESM source loaded via Node.js module system (~100–150 ms startup).');
  lines.push('- **BJS** = esbuild-bundled CJS single file — eliminates multi-file ESM module resolution.');
  lines.push('  Typically 20–40 ms faster per invocation than original JS.');
  lines.push('- **Go** and **Rust** binary cold-start is ~2–5 ms each.');
  lines.push('- BJS/JS ratio shows the gain from bundling alone (no algorithm change).');
  lines.push('- BJS/Go and BJS/Rust ratios show how close bundled JS gets to native binaries.');
  lines.push('');

  return lines.join('\n');
}

// ── Main ───────────────────────────────────────────────────────────────────────
async function main() {
  ensureBundledBinaries();
  ensureGoBinaries();
  ensureRustBinaries();

  const nodeVer = process.version;
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'js-utils-bench-'));
  const cleanup = () => { try { rmSync(tmp, { recursive: true, force: true }); } catch {} };
  process.on('exit', cleanup);
  process.on('SIGINT',  () => { cleanup(); process.exit(130); });
  process.on('SIGTERM', () => { cleanup(); process.exit(143); });

  // ── Generate fixtures (shared across all runs) ───────────────────────────────
  process.stderr.write('Generating fixtures...\n');

  const { a: envA, b: envB } = genEnvPair(80, 20);
  await Promise.all([
    fs.writeFile(path.join(tmp, 'large.env'),  genLargeEnv(100)),
    fs.writeFile(path.join(tmp, 'env-a.env'),  envA),
    fs.writeFile(path.join(tmp, 'env-b.env'),  envB),
    fs.writeFile(path.join(tmp, 'large.csv'),  genCsv(1000, 5)),
    fs.writeFile(path.join(tmp, 'data.json'),  genJson(50)),
    fs.writeFile(path.join(tmp, 'patch.json'), genPatch(25)),
  ]);
  await genPdf(path.join(tmp, 'test.pdf'), 5);
  genDedupDir(path.join(tmp, 'dedupdir'), 10, 3);
  genRenameDir(path.join(tmp, 'renamedir'), 50);

  // ── Execute all runs ─────────────────────────────────────────────────────────
  const allRunResults = [];

  for (let run = 1; run <= RUNS; run++) {
    console.log(`\nJS vs Go vs Rust Performance Benchmark — Run ${run}/${RUNS}`);
    console.log(`Iterations : ${ITERS}  (${WARMUP} warm-up + ${MEASURED} measured, reporting median)`);
    process.stderr.write(`\n─── Run ${run}/${RUNS} ───\n`);

    const results = await runAllBenchmarks(tmp, run);
    allRunResults.push(results);
    printRunTable(results);

    const totalJs   = results.reduce((s, r) => s + r.jsMs,   0);
    const totalBjs  = results.reduce((s, r) => s + r.bjsMs,  0);
    const totalGo   = results.reduce((s, r) => s + r.goMs,   0);
    const totalRust = results.reduce((s, r) => s + r.rustMs, 0);
    const avgBjsJs  = results.reduce((s, r) => s + r.bjsVsJs,  0) / results.length;
    const avgBjsGo  = results.reduce((s, r) => s + r.bjsVsGo,  0) / results.length;
    console.log(
      `\n  Avg BJS/JS: ${avgBjsJs.toFixed(1)}x  |  ` +
      `Avg BJS/Go: ${avgBjsGo.toFixed(2)}x`
    );
    console.log(
      `  Total JS: ${totalJs.toFixed(0)} ms  |  Total BJS: ${totalBjs.toFixed(0)} ms  |  ` +
      `Total Go: ${totalGo.toFixed(0)} ms  |  Total Rust: ${totalRust.toFixed(0)} ms`
    );
  }

  // ── Aggregate summary (if multiple runs) ─────────────────────────────────────
  if (RUNS > 1) {
    const labels = allRunResults[0].map(r => r.label);
    const aggResults = labels.map(label => {
      const jsMeds   = allRunResults.map(run => run.find(r => r.label === label).jsMs);
      const bjsMeds  = allRunResults.map(run => run.find(r => r.label === label).bjsMs);
      const goMeds   = allRunResults.map(run => run.find(r => r.label === label).goMs);
      const rustMeds = allRunResults.map(run => run.find(r => r.label === label).rustMs);
      const jsMs     = median(jsMeds);
      const bjsMs    = median(bjsMeds);
      const goMs     = median(goMeds);
      const rustMs   = median(rustMeds);
      return {
        label, jsMs, bjsMs, goMs, rustMs,
        bjsVsJs: jsMs / bjsMs, bjsVsGo: goMs / bjsMs, bjsVsRust: rustMs / bjsMs,
      };
    });

    console.log(`\nAggregate (median across ${RUNS} runs)`);
    printRunTable(aggResults);

    const totalJs   = aggResults.reduce((s, r) => s + r.jsMs,   0);
    const totalBjs  = aggResults.reduce((s, r) => s + r.bjsMs,  0);
    const totalGo   = aggResults.reduce((s, r) => s + r.goMs,   0);
    const totalRust = aggResults.reduce((s, r) => s + r.rustMs, 0);
    const avgBjsJs  = aggResults.reduce((s, r) => s + r.bjsVsJs,  0) / aggResults.length;
    const avgBjsGo  = aggResults.reduce((s, r) => s + r.bjsVsGo,  0) / aggResults.length;
    const bestBjsJs  = aggResults.reduce((a, b) => b.bjsVsJs > a.bjsVsJs ? b : a);
    const worstBjsJs = aggResults.reduce((a, b) => b.bjsVsJs < a.bjsVsJs ? b : a);
    console.log(`\n  Avg BJS/JS speedup   : ${avgBjsJs.toFixed(1)}x  (bundling gain)`);
    console.log(`  Avg BJS/Go ratio     : ${avgBjsGo.toFixed(2)}x`);
    console.log(`  Best  BJS/JS         : ${bestBjsJs.bjsVsJs.toFixed(1)}x  (${bestBjsJs.label})`);
    console.log(`  Worst BJS/JS         : ${worstBjsJs.bjsVsJs.toFixed(1)}x  (${worstBjsJs.label})`);
    console.log(`  Total JS time        : ${totalJs.toFixed(0)} ms`);
    console.log(`  Total BJS time       : ${totalBjs.toFixed(0)} ms`);
    console.log(`  Total Go time        : ${totalGo.toFixed(0)} ms`);
    console.log(`  Total Rust time      : ${totalRust.toFixed(0)} ms`);
    console.log(`  Overall BJS/JS speed : ${(totalJs / totalBjs).toFixed(1)}x`);
    console.log(`  Overall BJS/Go ratio : ${(totalGo / totalBjs).toFixed(2)}x`);
    console.log(`  Overall BJS/Rust ratio: ${(totalRust / totalBjs).toFixed(2)}x`);
  }

  console.log('\n  Note: JS = original ESM source. BJS = esbuild-bundled CJS (single file, no module resolution).');
  console.log('        Go and Rust binary cold-start is ~2–5 ms.\n');

  // ── Write markdown report ────────────────────────────────────────────────────
  if (REPORT) {
    const md = buildMarkdown(allRunResults, nodeVer);
    await fs.writeFile(REPORT, md, 'utf8');
    console.log(`Report saved to: ${REPORT}`);
  }
}

main().catch(err => { process.stderr.write(err.stack + '\n'); process.exit(1); });
