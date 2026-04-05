#!/usr/bin/env node
import { createReadStream, createWriteStream, promises as fs } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { parse as csvParse } from 'csv-parse';
import { stringify as csvStringify } from 'csv-stringify';
import { makeProgram } from './lib/args.mjs';
import { success, error } from './lib/output.mjs';

// ---------------------------------------------------------------------------
// Type inference (reused from config-convert logic)
// ---------------------------------------------------------------------------

function inferType(val) {
  if (val.toLowerCase() === 'true')  return true;
  if (val.toLowerCase() === 'false') return false;
  if (/^\d+$/.test(val))             return parseInt(val, 10);
  if (/^\d+\.\d+$/.test(val))        return parseFloat(val);
  return val;
}

function inferRecord(record) {
  return Object.fromEntries(
    Object.entries(record).map(([k, v]) => [k, inferType(String(v))])
  );
}

// ---------------------------------------------------------------------------
// CSV → JSON
// ---------------------------------------------------------------------------

async function csvToJson(inputPath, opts) {
  const rows = [];
  const parseOpts = {
    columns:          opts.noHeader ? (opts.keys ? opts.keys.split(',') : true) : true,
    skip_empty_lines: true,
    delimiter:        opts.delimiter ?? ',',
    relax_quotes:     true,
  };

  const input = inputPath === '-'
    ? process.stdin
    : createReadStream(inputPath);

  await new Promise((resolve, reject) => {
    input
      .pipe(csvParse(parseOpts))
      .on('data', row => rows.push(opts.infer ? inferRecord(row) : row))
      .on('end',  resolve)
      .on('error', reject);
  });

  const json = opts.pretty
    ? JSON.stringify(rows, null, 2)
    : JSON.stringify(rows);

  if (opts.output) {
    await fs.writeFile(opts.output, json + '\n', 'utf8');
    success(`Wrote ${rows.length} record(s) to "${opts.output}"`);
  } else {
    console.log(json);
  }
}

// ---------------------------------------------------------------------------
// JSON → CSV
// ---------------------------------------------------------------------------

async function jsonToCsv(inputPath, opts) {
  let text;
  if (inputPath === '-') {
    const chunks = [];
    for await (const chunk of process.stdin) chunks.push(chunk);
    text = Buffer.concat(chunks).toString('utf8');
  } else {
    text = await fs.readFile(inputPath, 'utf8');
  }

  const data = JSON.parse(text);
  const rows = Array.isArray(data) ? data : [data];

  if (rows.length === 0) {
    if (opts.output) await fs.writeFile(opts.output, '', 'utf8');
    return;
  }

  // Union of all keys across all records (no intermediate flat array)
  const headerSet = new Set();
  for (const row of rows) for (const k of Object.keys(row)) headerSet.add(k);
  const headers = [...headerSet];

  const outStream = opts.output
    ? createWriteStream(opts.output)
    : process.stdout;

  await pipeline(
    async function* () { yield* rows; },
    csvStringify({ header: true, columns: headers, delimiter: opts.delimiter ?? ',' }),
    outStream,
  );

  if (opts.output) success(`Wrote ${rows.length} record(s) to "${opts.output}"`);
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

const program = makeProgram('csv-json', 'Bidirectional CSV ↔ JSON converter');

program
  .argument('<input>', 'Input file path (use - for stdin)')
  .option('-o, --output <file>',   'Output file (default: stdout)')
  .option('--to-csv',              'Convert JSON → CSV (default: CSV → JSON)')
  .option('--delimiter <char>',    'CSV delimiter (default: ",")', ',')
  .option('--no-header',           'Treat first row as data, not header (CSV→JSON)')
  .option('--keys <list>',         'Column names when --no-header (comma-separated)')
  .option('--infer',               'Apply type inference to CSV values')
  .option('--pretty',              'Pretty-print JSON output');

async function run(opts, args) {
  const input = args[0];
  if (!input) throw new Error('Missing required argument: <input>');

  if (opts.toCsv) {
    await jsonToCsv(input, opts);
  } else {
    await csvToJson(input, opts);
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
