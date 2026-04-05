#!/usr/bin/env node
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { makeProgram } from './lib/args.mjs';
import { info, success, warn, error, printTable } from './lib/output.mjs';
import { walkDir, parseSize, ensureDir, hashFile, fileSize } from './lib/fs-utils.mjs';

// ---------------------------------------------------------------------------
// Keep strategy
// ---------------------------------------------------------------------------

async function pickKeeper(filePaths, strategy) {
  switch (strategy) {
    case 'last': {
      const stats = await Promise.all(filePaths.map(p => fs.stat(p).then(s => ({ p, mtime: s.mtimeMs }))));
      stats.sort((a, b) => b.mtime - a.mtime);
      return stats[0].p;
    }
    case 'shortest-path': {
      return filePaths.reduce((best, p) => p.split(path.sep).length < best.split(path.sep).length ? p : best);
    }
    default: { // 'first'
      const stats = await Promise.all(filePaths.map(p => fs.stat(p).then(s => ({ p, mtime: s.mtimeMs }))));
      stats.sort((a, b) => a.mtime - b.mtime);
      return stats[0].p;
    }
  }
}

// ---------------------------------------------------------------------------
// Move with collision avoidance
// ---------------------------------------------------------------------------

async function moveTo(src, destDir) {
  await ensureDir(destDir);
  let name = path.basename(src);
  let dest = path.join(destDir, name);
  let suffix = 2;
  while (true) {
    try {
      await fs.access(dest);
      // Exists — try a new name
      const ext  = path.extname(name);
      const stem = path.basename(name, ext);
      dest = path.join(destDir, `${stem}_${suffix}${ext}`);
      suffix++;
    } catch {
      break; // dest does not exist
    }
  }
  await fs.rename(src, dest);
  return dest;
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

const program = makeProgram('dedup', 'Find and remove duplicate files by SHA-256 hash');

program
  .argument('<directory>', 'Directory to scan')
  .option('-r, --recursive',         'Recurse into subdirectories')
  .option('--action <action>',       'What to do with duplicates: list | delete | move', 'list')
  .option('--move-to <dir>',         'Destination directory for --action move')
  .option('--keep <strategy>',       'Which copy to keep: first | last | shortest-path', 'first')
  .option('--min-size <size>',       'Skip files smaller than this (e.g. 1kb)')
  .option('-n, --dry-run',           'Show what would happen without doing it')
  .option('-o, --output <file>',     'Write JSON report to file');

async function run(opts, args) {
  const dir = args[0];
  if (!dir) throw new Error('Missing required argument: <directory>');

  const minBytes = opts.minSize ? parseSize(opts.minSize) : 0;
  if (opts.action === 'move' && !opts.moveTo) {
    throw new Error('--action move requires --move-to <dir>');
  }

  info(`Scanning "${dir}"...`);

  // Collect all files
  const hashMap = new Map(); // hash → [path, ...]
  let scanned = 0;
  let skipped = 0;

  for await (const filePath of walkDir(dir, { recursive: opts.recursive, filesOnly: true })) {
    const size = await fileSize(filePath);
    if (size < minBytes) { skipped++; continue; }
    const hash = await hashFile(filePath);
    if (!hashMap.has(hash)) hashMap.set(hash, []);
    hashMap.get(hash).push(filePath);
    scanned++;
  }

  // Find duplicate groups (more than one file with the same hash)
  const groups = [...hashMap.entries()]
    .filter(([, g]) => g.length > 1)
    .map(([hash, files]) => ({ hash, files }));

  info(`Scanned ${scanned} file(s), skipped ${skipped} small file(s). Found ${groups.length} duplicate group(s).`);

  if (groups.length === 0) {
    success('No duplicates found.');
    return;
  }

  // Build report
  const report = [];
  for (const { hash, files } of groups) {
    const keeper = await pickKeeper(files, opts.keep);
    const dupes  = files.filter(p => p !== keeper);
    report.push({ keeper, dupes, hash: hash.slice(0, 8) });
  }

  // Print summary table
  const rows = report.flatMap(({ keeper, dupes, hash }) => [
    [hash, path.relative(dir, keeper), 'keep', ''],
    ...dupes.map(d => ['', path.relative(dir, d), opts.action, '']),
  ]);
  printTable(['Hash', 'File', 'Action', ''], rows);

  // Execute action
  if (!opts.dryRun) {
    for (const { dupes } of report) {
      for (const dup of dupes) {
        try {
          if (opts.action === 'delete') {
            await fs.unlink(dup);
          } else if (opts.action === 'move') {
            const dest = await moveTo(dup, opts.moveTo);
            info(`Moved "${dup}" → "${dest}"`);
          }
        } catch (e) {
          error(`Failed on "${dup}": ${e.message}`);
        }
      }
    }
    const total = report.reduce((s, g) => s + g.dupes.length, 0);
    success(`${opts.action === 'list' ? 'Listed' : opts.action === 'delete' ? 'Deleted' : 'Moved'} ${total} duplicate(s).`);
  } else {
    info('Dry run — no files changed.');
  }

  // JSON report
  if (opts.output) {
    const jsonReport = report.map(({ keeper, dupes, hash }) => ({
      hash, keeper, duplicates: dupes,
    }));
    await fs.writeFile(opts.output, JSON.stringify(jsonReport, null, 2) + '\n', 'utf8');
    success(`Report written to "${opts.output}"`);
  }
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
