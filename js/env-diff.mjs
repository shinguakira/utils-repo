#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import chalk from 'chalk';
import { makeProgram } from './lib/args.mjs';
import { info, error } from './lib/output.mjs';

// ---------------------------------------------------------------------------
// Parser (same logic as config-convert but minimal — flat key/value only)
// ---------------------------------------------------------------------------

function parseFile(text) {
  const map = new Map();
  for (let line of text.split(/\r?\n/)) {
    line = line.trim();
    if (!line || line.startsWith('#') || line.startsWith('!')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1);
    if ((val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (key) map.set(key, val);
  }
  return map;
}

// ---------------------------------------------------------------------------
// Diff helpers
// ---------------------------------------------------------------------------

function maskValue(val) {
  if (!val) return '(empty)';
  return val.slice(0, 2) + '****';
}

function diff(mapA, mapB, showValues) {
  const keysA = new Set(mapA.keys());
  const keysB = new Set(mapB.keys());

  const onlyInA = [...keysA].filter(k => !keysB.has(k));
  const onlyInB = [...keysB].filter(k => !keysA.has(k));
  const changed = [...keysA].filter(k => keysB.has(k) && mapA.get(k) !== mapB.get(k));
  const same    = [...keysA].filter(k => keysB.has(k) && mapA.get(k) === mapB.get(k));

  return { onlyInA, onlyInB, changed, same };
}

// ---------------------------------------------------------------------------
// Output formatters
// ---------------------------------------------------------------------------

function printTable(mapA, mapB, result, showValues) {
  const fmt = (val) => showValues ? val : maskValue(val);
  const parts = [];

  if (result.onlyInA.length) {
    parts.push(chalk.red.bold('\n— Only in file A (missing from B):'));
    for (const k of result.onlyInA)
      parts.push(chalk.red(`  ${k} = ${fmt(mapA.get(k))}`));
  }

  if (result.onlyInB.length) {
    parts.push(chalk.green.bold('\n+ Only in file B (missing from A):'));
    for (const k of result.onlyInB)
      parts.push(chalk.green(`  ${k} = ${fmt(mapB.get(k))}`));
  }

  if (result.changed.length) {
    parts.push(chalk.yellow.bold('\n~ Changed values:'));
    for (const k of result.changed) {
      parts.push(chalk.yellow(`  ${k}`));
      if (showValues) {
        parts.push(chalk.red(`    A: ${mapA.get(k)}`));
        parts.push(chalk.green(`    B: ${mapB.get(k)}`));
      }
    }
  }

  parts.push(`\n${chalk.dim(`Same: ${result.same.length} key(s) | Only in A: ${result.onlyInA.length} | Only in B: ${result.onlyInB.length} | Changed: ${result.changed.length}`)}`);
  process.stdout.write(parts.join('\n') + '\n');
}

function printJson(mapA, mapB, result, showValues) {
  const fmt = (val) => showValues ? val : maskValue(val);
  const out = {
    onlyInA: Object.fromEntries(result.onlyInA.map(k => [k, fmt(mapA.get(k))])),
    onlyInB: Object.fromEntries(result.onlyInB.map(k => [k, fmt(mapB.get(k))])),
    changed: Object.fromEntries(result.changed.map(k => [k, {
      a: fmt(mapA.get(k)),
      b: fmt(mapB.get(k)),
    }])),
  };
  process.stdout.write(JSON.stringify(out, null, 2) + '\n');
}

function printCsv(mapA, mapB, result, showValues) {
  const fmt = (val) => showValues ? val : maskValue(val);
  const lines = ['key,status,value_a,value_b'];
  for (const k of result.onlyInA)
    lines.push(`${k},only_in_a,${fmt(mapA.get(k))},`);
  for (const k of result.onlyInB)
    lines.push(`${k},only_in_b,,${fmt(mapB.get(k))}`);
  for (const k of result.changed)
    lines.push(`${k},changed,${fmt(mapA.get(k))},${fmt(mapB.get(k))}`);
  process.stdout.write(lines.join('\n') + '\n');
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

const program = makeProgram('env-diff', 'Compare two .env or .properties files');

program
  .argument('<file-a>', 'First env file')
  .argument('<file-b>', 'Second env file')
  .option('--values',          'Show actual values (default: masked)')
  .option('-o, --output <fmt>','Output format: table (default) | json | csv', 'table');

function run(opts, args) {
  const [fileA, fileB] = args;
  if (!fileA || !fileB) throw new Error('Two file paths are required');

  let textA, textB;
  try { textA = readFileSync(fileA, 'utf8'); } catch { throw new Error(`Cannot read: ${fileA}`); }
  try { textB = readFileSync(fileB, 'utf8'); } catch { throw new Error(`Cannot read: ${fileB}`); }

  const mapA = parseFile(textA);
  const mapB = parseFile(textB);
  const result = diff(mapA, mapB, opts.values);

  if (result.onlyInA.length === 0 && result.onlyInB.length === 0 && result.changed.length === 0) {
    info('Files are identical (no key differences found).');
    return;
  }

  switch (opts.output) {
    case 'json': printJson(mapA, mapB, result, opts.values); break;
    case 'csv':  printCsv(mapA, mapB, result, opts.values); break;
    default:     printTable(mapA, mapB, result, opts.values);
  }
}

try {
  program.parse(process.argv);
  run(program.opts(), program.args);
} catch (err) {
  if (err.code === 'commander.helpDisplayed') process.exit(0);
  if (err.code?.startsWith('commander.')) process.exit(1);
  error(err.message);
  if (process.env.DEBUG) console.error(err.stack);
  process.exit(1);
}
