import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { promises as fs } from 'node:fs';
import { run, RESOURCES_DIR, makeTmpDir, cleanDir } from './helpers.mjs';

const R = (rel) => path.join(RESOURCES_DIR, rel);

describe('csv-json — CSV to JSON', () => {
  it('converts basic CSV to JSON array', async () => {
    const { stdout, exitCode } = await run('csv-json.mjs', [R('csv/simple.csv')]);
    assert.strictEqual(exitCode, 0);
    const result = JSON.parse(stdout);
    assert.strictEqual(result.length, 3);
    assert.strictEqual(result[0].name, 'Alice');
    assert.strictEqual(result[0].age,  '30');   // no --infer, stays string
    assert.strictEqual(result[0].city, 'New York');
  });

  it('--infer applies type inference to values', async () => {
    const { stdout, exitCode } = await run('csv-json.mjs', ['--infer', R('csv/types.csv')]);
    assert.strictEqual(exitCode, 0);
    const result = JSON.parse(stdout);
    assert.strictEqual(result[0].age,    30);
    assert.strictEqual(result[0].active, true);
    assert.strictEqual(result[0].score,  9.5);
    assert.strictEqual(result[1].active, false);
  });

  it('--pretty produces formatted JSON', async () => {
    const { stdout, exitCode } = await run('csv-json.mjs', ['--pretty', R('csv/simple.csv')]);
    assert.strictEqual(exitCode, 0);
    // Pretty JSON has newlines and indentation
    assert.match(stdout, /\n  /);
    const result = JSON.parse(stdout);
    assert.strictEqual(result.length, 3);
  });

  it('--delimiter accepts semicolon-delimited CSV', async () => {
    const { stdout, exitCode } = await run('csv-json.mjs', ['--delimiter', ';', R('csv/semicolon.csv')]);
    assert.strictEqual(exitCode, 0);
    const result = JSON.parse(stdout);
    assert.strictEqual(result.length, 2);
    assert.strictEqual(result[0].name, 'Alice');
    assert.strictEqual(result[0].age,  '30');
    assert.strictEqual(result[0].city, 'New York');
  });

  it('writes output to file with -o', async (t) => {
    const tmpDir = await makeTmpDir('csv-');
    t.after(() => cleanDir(tmpDir));

    const outFile = path.join(tmpDir, 'out.json');
    const { exitCode } = await run('csv-json.mjs', [R('csv/simple.csv'), '-o', outFile]);
    assert.strictEqual(exitCode, 0);

    const result = JSON.parse(await fs.readFile(outFile, 'utf8'));
    assert.strictEqual(result.length, 3);
  });

  it('missing input file → non-zero exit', async () => {
    const { exitCode } = await run('csv-json.mjs', ['/no/such/file.csv']);
    assert.notStrictEqual(exitCode, 0);
  });
});

describe('csv-json — JSON to CSV', () => {
  it('converts JSON array to CSV with header', async (t) => {
    const tmpDir = await makeTmpDir('csv-');
    t.after(() => cleanDir(tmpDir));

    const jsonFile = path.join(tmpDir, 'data.json');
    await fs.writeFile(jsonFile, JSON.stringify([
      { name: 'Alice', age: 30 },
      { name: 'Bob',   age: 25 },
    ]));

    const { stdout, exitCode } = await run('csv-json.mjs', ['--to-csv', jsonFile]);
    assert.strictEqual(exitCode, 0);
    const lines = stdout.trim().split('\n');
    assert.strictEqual(lines[0].trim(), 'name,age');
    assert.match(lines[1], /Alice/);
    assert.match(lines[2], /Bob/);
  });

  it('round-trips CSV → JSON → CSV', async (t) => {
    const tmpDir = await makeTmpDir('csv-');
    t.after(() => cleanDir(tmpDir));

    const jsonFile = path.join(tmpDir, 'round.json');
    const csvFile  = path.join(tmpDir, 'round.csv');

    // CSV → JSON
    await run('csv-json.mjs', [R('csv/simple.csv'), '-o', jsonFile]);
    // JSON → CSV
    const { exitCode } = await run('csv-json.mjs', ['--to-csv', jsonFile, '-o', csvFile]);
    assert.strictEqual(exitCode, 0);

    const content = await fs.readFile(csvFile, 'utf8');
    assert.match(content, /Alice/);
    assert.match(content, /Bob/);
    assert.match(content, /Charlie/);
  });

  it('handles empty JSON array', async (t) => {
    const tmpDir = await makeTmpDir('csv-');
    t.after(() => cleanDir(tmpDir));

    const jsonFile = path.join(tmpDir, 'empty.json');
    const csvFile  = path.join(tmpDir, 'empty.csv');
    await fs.writeFile(jsonFile, '[]');

    const { exitCode } = await run('csv-json.mjs', ['--to-csv', jsonFile, '-o', csvFile]);
    assert.strictEqual(exitCode, 0);
    const content = await fs.readFile(csvFile, 'utf8');
    assert.strictEqual(content, '');
  });
});
