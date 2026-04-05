#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import chalk from 'chalk';
import { makeProgram } from './lib/args.mjs';
import { success, error } from './lib/output.mjs';
import { deepGet, deepSet, deepDel } from './lib/fs-utils.mjs';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function readJson(filePath) {
  let text;
  try { text = readFileSync(filePath, 'utf8'); } catch { throw new Error(`Cannot read: ${filePath}`); }
  try { return JSON.parse(text); } catch (e) { throw new Error(`Invalid JSON in "${filePath}": ${e.message}`); }
}

import { writeFileSync } from 'node:fs';

function writeOrPrint(obj, opts) {
  const indent = opts.indent ?? 2;
  const out = JSON.stringify(obj, null, indent) + '\n';
  if (opts.output) {
    writeFileSync(opts.output, out, 'utf8');
    success(`Written to "${opts.output}"`);
  } else {
    process.stdout.write(out);
  }
}

// ---------------------------------------------------------------------------
// Deep merge (objects merged recursively; arrays replaced)
// ---------------------------------------------------------------------------

function deepMerge(target, source) {
  if (typeof source !== 'object' || source === null || Array.isArray(source)) return source;
  const out = { ...target };
  for (const [k, v] of Object.entries(source)) {
    if (typeof v === 'object' && v !== null && !Array.isArray(v) &&
        typeof target[k] === 'object' && target[k] !== null && !Array.isArray(target[k])) {
      out[k] = deepMerge(target[k], v);
    } else {
      out[k] = v;
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Structural diff (recursive, color-coded)
// ---------------------------------------------------------------------------

function printDiff(a, b, prefix = '', out = []) {
  const keysA = new Set(typeof a === 'object' && a ? Object.keys(a) : []);
  const keysB = new Set(typeof b === 'object' && b ? Object.keys(b) : []);

  const allKeys = new Set([...keysA, ...keysB]);

  for (const key of [...allKeys].sort()) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (!keysA.has(key)) {
      out.push(chalk.green(`+ ${path}: ${JSON.stringify(b[key])}`));
    } else if (!keysB.has(key)) {
      out.push(chalk.red(`- ${path}: ${JSON.stringify(a[key])}`));
    } else if (
      typeof a[key] === 'object' && a[key] !== null && !Array.isArray(a[key]) &&
      typeof b[key] === 'object' && b[key] !== null && !Array.isArray(b[key])
    ) {
      printDiff(a[key], b[key], path, out);
    } else if (a[key] !== b[key] && JSON.stringify(a[key]) !== JSON.stringify(b[key])) {
      out.push(chalk.yellow(`~ ${path}:`));
      out.push(chalk.red(`    A: ${JSON.stringify(a[key])}`));
      out.push(chalk.green(`    B: ${JSON.stringify(b[key])}`));
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

function cmdMerge(files, opts) {
  if (files.length < 2) throw new Error('merge requires at least 2 files');
  let result = readJson(files[0]);
  for (let i = 1; i < files.length; i++) {
    result = deepMerge(result, readJson(files[i]));
  }
  writeOrPrint(result, opts);
}

function cmdGet(files, opts) {
  if (files.length < 2) throw new Error('get requires <file> <key-path>');
  const [filePath, keyPath] = files;
  const obj = readJson(filePath);
  const val = deepGet(obj, keyPath);
  if (val === undefined) throw new Error(`Key not found: "${keyPath}"`);
  writeOrPrint(val, opts);
}

function cmdSet(files, opts) {
  if (files.length < 3) throw new Error('set requires <file> <key-path> <value>');
  const [filePath, keyPath, rawVal] = files;
  const obj = readJson(filePath);
  let parsed;
  try { parsed = JSON.parse(rawVal); } catch { parsed = rawVal; }
  deepSet(obj, keyPath, parsed);
  writeOrPrint(obj, opts);
}

function cmdDel(files, opts) {
  if (files.length < 2) throw new Error('del requires <file> <key-path>');
  const [filePath, keyPath] = files;
  const obj = readJson(filePath);
  deepDel(obj, keyPath);
  writeOrPrint(obj, opts);
}

function cmdKeys(files, opts) {
  if (files.length < 1) throw new Error('keys requires <file>');
  const [filePath, keyPath] = files;
  const obj = readJson(filePath);
  const target = keyPath ? deepGet(obj, keyPath) : obj;
  if (typeof target !== 'object' || target === null) {
    throw new Error(`"${keyPath ?? 'root'}" is not an object`);
  }
  process.stdout.write(Object.keys(target).join('\n') + '\n');
}

function cmdFmt(files, opts) {
  if (files.length < 1) throw new Error('fmt requires <file>');
  writeOrPrint(readJson(files[0]), opts);
}

function cmdDiff(files, opts) {
  if (files.length < 2) throw new Error('diff requires <file-a> <file-b>');
  const a = readJson(files[0]);
  const b = readJson(files[1]);
  const out = printDiff(a, b);
  if (out.length) process.stdout.write(out.join('\n') + '\n');
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

const program = makeProgram('json-tool', 'Lightweight JSON manipulation tool');

program
  .argument('<command>', 'merge | get | set | del | keys | fmt | diff')
  .argument('[args...]', 'Arguments for the command')
  .option('-o, --output <file>', 'Write output to file instead of stdout')
  .option('--indent <n>',        'JSON indent spaces (default: 2)', (v) => parseInt(v, 10), 2);

function run(opts, args) {
  const [cmd, ...rest] = args;

  switch (cmd) {
    case 'merge': return cmdMerge(rest, opts);
    case 'get':   return cmdGet(rest, opts);
    case 'set':   return cmdSet(rest, opts);
    case 'del':   return cmdDel(rest, opts);
    case 'keys':  return cmdKeys(rest, opts);
    case 'fmt':   return cmdFmt(rest, opts);
    case 'diff':  return cmdDiff(rest, opts);
    default:
      throw new Error(`Unknown command: "${cmd}". Use merge | get | set | del | keys | fmt | diff`);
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
