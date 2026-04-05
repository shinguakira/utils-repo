#!/usr/bin/env node
import { promises as fs } from 'node:fs';
import path from 'node:path';
import fg from 'fast-glob';
import { makeProgram } from './lib/args.mjs';
import { info, success, warn, error, printTable } from './lib/output.mjs';
import { walkDir } from './lib/fs-utils.mjs';

// ---------------------------------------------------------------------------
// Case transformations
// ---------------------------------------------------------------------------

const WORD_SPLIT = /[\s\-_\.]+/;

function toWords(str) {
  return str.split(WORD_SPLIT).filter(Boolean);
}

function applyCase(str, style) {
  const words = toWords(str);
  switch (style) {
    case 'lower':  return str.toLowerCase();
    case 'upper':  return str.toUpperCase();
    case 'kebab':  return words.map(w => w.toLowerCase()).join('-');
    case 'snake':  return words.map(w => w.toLowerCase()).join('_');
    case 'camel':  return words.map((w, i) =>
                     i === 0 ? w.toLowerCase() : w[0].toUpperCase() + w.slice(1).toLowerCase()
                   ).join('');
    case 'title':  return words.map(w => w[0].toUpperCase() + w.slice(1).toLowerCase()).join(' ');
    default: throw new Error(`Unknown case style: "${style}". Use lower|upper|kebab|snake|camel|title`);
  }
}

// ---------------------------------------------------------------------------
// Rename transformation
// ---------------------------------------------------------------------------

function buildPattern(find) {
  const reMatch = find.match(/^\/(.+)\/([gimsuy]*)$/);
  if (reMatch) {
    return new RegExp(reMatch[1], reMatch[2] || 'g');
  }
  // Literal string — escape and replace all occurrences
  return new RegExp(find.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g');
}

function buildNewName(name, ext, opts, counter, findPattern) {
  let stem = name;

  // 1. find / replace (pattern compiled once outside the loop)
  if (findPattern) {
    findPattern.lastIndex = 0;
    stem = stem.replace(findPattern, opts.replace ?? '');
  }

  // 2. case
  if (opts.case) stem = applyCase(stem, opts.case);

  // 3. prefix / suffix
  if (opts.prefix) stem = opts.prefix + stem;
  if (opts.suffix) stem = stem + opts.suffix;

  // 4. extension
  const newExt = opts.ext
    ? (opts.ext.startsWith('.') ? opts.ext : '.' + opts.ext)
    : ext;

  // 5. number prefix
  if (opts.number) {
    const pad = opts.numberPad ?? 3;
    const n = String((opts.numberStart ?? 1) + counter).padStart(pad, '0');
    stem = n + '-' + stem;
  }

  return stem + newExt;
}

// ---------------------------------------------------------------------------
// Collect targets
// ---------------------------------------------------------------------------

const GLOB_CHARS = /[*?{[]/;

async function collectTargets(input, opts) {
  const targets = [];

  if (GLOB_CHARS.test(input)) {
    // Glob pattern
    const matches = await fg(input, {
      onlyFiles:       !!opts.filesOnly,
      onlyDirectories: !!opts.dirsOnly,
      absolute: true,
      dot: true,
    });
    targets.push(...matches);
  } else {
    // Directory path
    const stat = await fs.stat(input).catch(() => null);
    if (!stat) throw new Error(`Path not found: ${input}`);

    if (stat.isDirectory()) {
      for await (const p of walkDir(input, {
        recursive:  !!opts.recursive,
        filesOnly:  !!opts.filesOnly,
        dirsOnly:   !!opts.dirsOnly,
      })) {
        targets.push(p);
      }
    } else {
      targets.push(path.resolve(input));
    }
  }

  return targets;
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

const program = makeProgram('rename', 'Bulk rename files and folders');

program
  .argument('<path>', 'Directory path or glob pattern')
  .option('--find <pattern>',      'Find string or /regex/ in name')
  .option('--replace <str>',       'Replacement string (supports $1 groups)', '')
  .option('--prefix <str>',        'Add prefix to each name')
  .option('--suffix <str>',        'Add suffix (before extension)')
  .option('--ext <ext>',           'Replace extension (e.g. .mjs)')
  .option('--case <style>',        'Case transform: lower|upper|kebab|snake|camel|title')
  .option('--number',              'Add sequential number prefix')
  .option('--number-start <n>',    'Starting number for --number', (v) => parseInt(v, 10), 1)
  .option('--number-pad <n>',      'Pad width for --number', (v) => parseInt(v, 10), 3)
  .option('--files-only',          'Only rename files')
  .option('--dirs-only',           'Only rename directories')
  .option('-r, --recursive',       'Recurse into subdirectories')
  .option('-n, --dry-run',         'Show changes without renaming');

async function run(opts, args) {
  const input = args[0];
  if (!input) throw new Error('Missing required argument: <path>');

  const targets = await collectTargets(input, opts);

  if (targets.length === 0) {
    warn('No matching files/folders found.');
    return;
  }

  // Sort deepest paths first to avoid parent renames invalidating child paths
  targets.sort((a, b) => {
    const da = a.split(path.sep).length;
    const db = b.split(path.sep).length;
    return db - da;
  });

  // Compile find pattern once for all files
  const findPattern = opts.find ? buildPattern(opts.find) : null;

  // Build rename plan
  const plan = [];
  let counter = 0;

  for (const src of targets) {
    const dir  = path.dirname(src);
    const base = path.basename(src);
    const ext  = path.extname(base);
    const stem = path.basename(base, ext);

    const newBase = buildNewName(stem, ext, opts, counter++, findPattern);

    if (newBase === base) {
      plan.push({ src, dst: src, status: 'skip' });
    } else {
      plan.push({ src, dst: path.join(dir, newBase), status: 'rename' });
    }
  }

  // Check for collisions among renames
  const dstSet = new Map();
  let hasConflict = false;
  for (const item of plan) {
    if (item.status !== 'rename') continue;
    if (dstSet.has(item.dst)) {
      error(`Collision: "${item.src}" and "${dstSet.get(item.dst)}" would both become "${item.dst}"`);
      hasConflict = true;
    } else {
      dstSet.set(item.dst, item.src);
    }
  }
  if (hasConflict) {
    error('Aborting due to naming conflicts.');
    process.exit(1);
  }

  // Print table
  const rows = plan.map(({ src, dst, status }) => [
    path.basename(src),
    path.basename(dst),
    status,
  ]);
  printTable(['Old Name', 'New Name', 'Status'], rows);

  if (opts.dryRun) {
    info(`Dry run — no files changed. ${plan.filter(p => p.status === 'rename').length} would be renamed.`);
    return;
  }

  // Execute renames
  let renamed = 0;
  for (const { src, dst, status } of plan) {
    if (status !== 'rename') continue;
    try {
      await fs.rename(src, dst);
      renamed++;
    } catch (e) {
      error(`Failed to rename "${src}": ${e.message}`);
    }
  }
  success(`Renamed ${renamed} item(s).`);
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
