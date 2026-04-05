#!/usr/bin/env node
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { makeProgram } from './lib/args.mjs';
import { error } from './lib/output.mjs';
import { deepSet } from './lib/fs-utils.mjs';

// ---------------------------------------------------------------------------
// Parsers
// ---------------------------------------------------------------------------

/**
 * Parse a .env file. Returns { entries: [{key, value}], comments: string[] }
 */
function parseEnv(text) {
  const entries = [];
  const comments = [];

  for (let line of text.split(/\r?\n/)) {
    line = line.trim();
    if (!line) continue;
    if (line.startsWith('#')) {
      comments.push(line.slice(1).trim());
      continue;
    }
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1);
    // Unquote surrounding "..." or '...'
    if ((val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (key) entries.push({ key, value: val });
  }

  return { entries, comments };
}

/**
 * Parse a Java .properties file. Returns { entries, comments, profile }
 * Profile is extracted from filename like application-dev.properties → "dev"
 */
function parseProperties(text, filename) {
  const entries = [];
  const comments = [];

  // Join continuation lines (backslash at end of line)
  const joined = text.replace(/\\\r?\n\s*/g, '');

  for (let line of joined.split(/\r?\n/)) {
    line = line.trim();
    if (!line) continue;
    if (line.startsWith('#') || line.startsWith('!')) {
      comments.push(line.slice(1).trim());
      continue;
    }
    // Split on first = or :
    const m = line.match(/^([^=:]+)[=:](.*)$/);
    if (!m) continue;
    const key = m[1].trim();
    const value = m[2].trim();
    if (key) entries.push({ key, value });
  }

  // Detect Spring profile from filename
  const profileMatch = path.basename(filename).match(/^application-(.+)\.properties$/i);
  const profile = profileMatch ? profileMatch[1] : null;

  return { entries, comments, profile };
}

// ---------------------------------------------------------------------------
// Type inference
// ---------------------------------------------------------------------------

function inferType(val) {
  if (val.toLowerCase() === 'true')  return true;
  if (val.toLowerCase() === 'false') return false;
  if (/^\d+$/.test(val))             return parseInt(val, 10);
  if (/^\d+\.\d+$/.test(val))        return parseFloat(val);
  // Comma-separated list: "a,b,c" (no spaces around commas, at least one comma)
  if (/^[^,\s]+(,[^,\s]+)+$/.test(val)) return val.split(',');
  return val;
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

const program = makeProgram('config-convert', 'Convert .env or Java .properties files to JSON');

program
  .argument('<input>', 'Input file (.env or .properties)')
  .option('-o, --output <file>',   'Write output to file instead of stdout')
  .option('-f, --flat',            'Flat output — do not nest dotted keys')
  .option('-c, --comments',        'Include comments as __comments__ array')
  .option('--no-infer',            'Disable type inference — keep all values as strings')
  .option('-p, --profile <name>',  'Override detected Spring profile name');

function run(opts, args) {
  const inputPath = args[0];

  let text;
  try {
    text = readFileSync(inputPath, 'utf8');
  } catch {
    throw new Error(`Cannot read file: ${inputPath}`);
  }

  const base = path.basename(inputPath).toLowerCase();
  const isProperties = base.endsWith('.properties');

  let parsed;
  if (isProperties) {
    parsed = parseProperties(text, inputPath);
  } else {
    // .env or any other file treated as env format
    parsed = parseEnv(text);
    parsed.profile = null;
  }

  const result = {};

  // Spring profile
  const profile = opts.profile ?? parsed.profile;
  if (profile) result.__profile__ = profile;

  // Comments
  if (opts.comments && parsed.comments.length > 0) {
    result.__comments__ = parsed.comments;
  }

  // Build entries
  for (const { key, value } of parsed.entries) {
    const typed = opts.infer !== false ? inferType(value) : value;
    if (opts.flat) {
      result[key] = typed;
    } else {
      deepSet(result, key, typed);
    }
  }

  const output = JSON.stringify(result, null, 2);

  if (opts.output) {
    writeFileSync(opts.output, output + '\n', 'utf8');
  } else {
    process.stdout.write(output + '\n');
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
