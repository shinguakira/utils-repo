import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { promises as fs } from 'node:fs';
import { run, RESOURCES_DIR, makeTmpDir, cleanDir, stripAnsi } from './helpers.mjs';

const R = (rel) => path.join(RESOURCES_DIR, rel);

describe('json-tool merge', () => {
  it('deep-merges two JSON files — later file wins on conflict', async () => {
    const { stdout, exitCode } = await run('json-tool.mjs', [
      'merge', R('json/base.json'), R('json/override.json'),
    ]);
    assert.strictEqual(exitCode, 0);
    const result = JSON.parse(stdout);
    // override wins on nested keys
    assert.strictEqual(result.server.host, 'prod-server');
    assert.strictEqual(result.server.port, 443);
    assert.strictEqual(result.server.ssl,  true);
    // base key preserved where not overridden
    assert.deepStrictEqual(result.database, { host: 'localhost', port: 5432 });
    // new key from override appears
    assert.deepStrictEqual(result.logging, { level: 'info' });
    // scalar overridden
    assert.strictEqual(result.debug, false);
  });

  it('merge requires at least 2 files → non-zero exit', async () => {
    const { exitCode, stderr } = await run('json-tool.mjs', ['merge', R('json/base.json')]);
    assert.notStrictEqual(exitCode, 0);
    assert.match(stderr, /at least 2/);
  });
});

describe('json-tool get', () => {
  it('retrieves a deeply nested value', async () => {
    const { stdout, exitCode } = await run('json-tool.mjs', ['get', R('json/nested.json'), 'a.b.c']);
    assert.strictEqual(exitCode, 0);
    assert.strictEqual(JSON.parse(stdout), 'deep-value');
  });

  it('retrieves a numeric value', async () => {
    const { stdout } = await run('json-tool.mjs', ['get', R('json/nested.json'), 'a.b.d']);
    assert.strictEqual(JSON.parse(stdout), 42);
  });

  it('exits non-zero for missing key', async () => {
    const { exitCode, stderr } = await run('json-tool.mjs', ['get', R('json/nested.json'), 'x.y.z']);
    assert.notStrictEqual(exitCode, 0);
    assert.match(stderr, /Key not found/);
  });
});

describe('json-tool set', () => {
  it('sets a value and prints modified JSON', async () => {
    const { stdout, exitCode } = await run('json-tool.mjs', [
      'set', R('json/nested.json'), 'a.b.c', '"new-value"',
    ]);
    assert.strictEqual(exitCode, 0);
    const result = JSON.parse(stdout);
    assert.strictEqual(result.a.b.c, 'new-value');
    // Other keys preserved
    assert.strictEqual(result.a.b.d, 42);
  });

  it('sets a numeric value', async () => {
    const { stdout } = await run('json-tool.mjs', ['set', R('json/base.json'), 'server.port', '9090']);
    const result = JSON.parse(stdout);
    assert.strictEqual(result.server.port, 9090);
  });

  it('writes modified JSON to --output file', async (t) => {
    const tmpDir = await makeTmpDir('jt-');
    t.after(() => cleanDir(tmpDir));

    const outFile = path.join(tmpDir, 'out.json');
    const { exitCode } = await run('json-tool.mjs', [
      'set', R('json/base.json'), 'debug', 'false', '-o', outFile,
    ]);
    assert.strictEqual(exitCode, 0);
    const result = JSON.parse(await fs.readFile(outFile, 'utf8'));
    assert.strictEqual(result.debug, false);
  });
});

describe('json-tool del', () => {
  it('removes a key from the output', async () => {
    const { stdout, exitCode } = await run('json-tool.mjs', ['del', R('json/base.json'), 'debug']);
    assert.strictEqual(exitCode, 0);
    const result = JSON.parse(stdout);
    assert.strictEqual(result.debug, undefined);
    assert.ok('server' in result); // other keys remain
  });

  it('removes a nested key', async () => {
    const { stdout } = await run('json-tool.mjs', ['del', R('json/nested.json'), 'a.b.c']);
    const result = JSON.parse(stdout);
    assert.strictEqual(result.a.b.c, undefined);
    assert.strictEqual(result.a.b.d, 42);
  });
});

describe('json-tool keys', () => {
  it('lists top-level keys, one per line', async () => {
    const { stdout, exitCode } = await run('json-tool.mjs', ['keys', R('json/base.json')]);
    assert.strictEqual(exitCode, 0);
    const keys = stdout.trim().split('\n').map(s => s.trim());
    assert.ok(keys.includes('server'));
    assert.ok(keys.includes('database'));
    assert.ok(keys.includes('debug'));
  });

  it('lists keys at a nested path', async () => {
    const { stdout } = await run('json-tool.mjs', ['keys', R('json/nested.json'), 'a.b']);
    const keys = stdout.trim().split('\n').map(s => s.trim());
    assert.ok(keys.includes('c'));
    assert.ok(keys.includes('d'));
  });
});

describe('json-tool fmt', () => {
  it('pretty-prints a JSON file', async (t) => {
    const tmpDir = await makeTmpDir('jt-');
    t.after(() => cleanDir(tmpDir));

    // Write a compact JSON
    const compact = path.join(tmpDir, 'compact.json');
    await fs.writeFile(compact, '{"a":1,"b":2}');

    const { stdout, exitCode } = await run('json-tool.mjs', ['fmt', compact]);
    assert.strictEqual(exitCode, 0);
    assert.match(stdout, /\n/);  // has newlines — it's pretty
    assert.deepStrictEqual(JSON.parse(stdout), { a: 1, b: 2 });
  });

  it('exits non-zero for invalid JSON', async () => {
    const { exitCode, stderr } = await run('json-tool.mjs', ['fmt', R('json/invalid.json')]);
    assert.notStrictEqual(exitCode, 0);
    assert.match(stderr, /Invalid JSON/);
  });
});

describe('json-tool diff', () => {
  it('shows added, removed, and changed keys', async () => {
    const { stdout, exitCode } = await run('json-tool.mjs', ['diff', R('json/base.json'), R('json/override.json')]);
    assert.strictEqual(exitCode, 0);
    const out = stripAnsi(stdout);
    // server.host changed
    assert.match(out, /server\.host/);
    // logging is new in override (added)
    assert.match(out, /logging/);
    // database is only in base (removed)
    assert.match(out, /database/);
  });

  it('diff requires 2 files → non-zero exit', async () => {
    const { exitCode, stderr } = await run('json-tool.mjs', ['diff', R('json/base.json')]);
    assert.notStrictEqual(exitCode, 0);
    assert.match(stderr, /diff requires/);
  });
});

describe('json-tool — error cases', () => {
  it('unknown command → non-zero exit', async () => {
    const { exitCode, stderr } = await run('json-tool.mjs', ['badcmd', R('json/base.json')]);
    assert.notStrictEqual(exitCode, 0);
    assert.match(stderr, /Unknown command/);
  });

  it('invalid JSON file → non-zero exit', async () => {
    const { exitCode, stderr } = await run('json-tool.mjs', ['fmt', R('json/invalid.json')]);
    assert.notStrictEqual(exitCode, 0);
    assert.match(stderr, /Invalid JSON/);
  });
});
