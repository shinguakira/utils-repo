import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { makeTmpDir, cleanDir } from '../helpers.mjs';

// Import lib directly — no external deps, safe to import in test process
import {
  parseSize, deepGet, deepSet, deepDel, hashFile, walkDir, ensureDir,
} from '../../../js/lib/fs-utils.mjs';

// ---------------------------------------------------------------------------
// parseSize
// ---------------------------------------------------------------------------

describe('parseSize', () => {
  it('plain bytes',                 () => assert.strictEqual(parseSize('512'),    512));
  it('bytes with unit b',           () => assert.strictEqual(parseSize('512b'),   512));
  it('kilobytes',                   () => assert.strictEqual(parseSize('1kb'),    1024));
  it('megabytes',                   () => assert.strictEqual(parseSize('10mb'),   10 * 1024 ** 2));
  it('gigabytes',                   () => assert.strictEqual(parseSize('2gb'),    2 * 1024 ** 3));
  it('decimal megabytes',           () => assert.strictEqual(parseSize('1.5mb'),  Math.round(1.5 * 1024 ** 2)));
  it('case insensitive',            () => assert.strictEqual(parseSize('5MB'),    5 * 1024 ** 2));
  it('whitespace trimmed',          () => assert.strictEqual(parseSize(' 4kb '),  4096));
  it('invalid input throws',        () => assert.throws(() => parseSize('abc'), /Invalid size/));
});

// ---------------------------------------------------------------------------
// deepGet
// ---------------------------------------------------------------------------

describe('deepGet', () => {
  const obj = { a: { b: { c: 42 } }, x: 'flat' };

  it('retrieves top-level key',     () => assert.strictEqual(deepGet(obj, 'x'),       'flat'));
  it('retrieves nested key',        () => assert.strictEqual(deepGet(obj, 'a.b.c'),   42));
  it('returns undefined for missing', () => assert.strictEqual(deepGet(obj, 'a.z'),   undefined));
  it('returns full object for empty path', () => assert.deepStrictEqual(deepGet(obj, ''), obj));
  it('safe on deeply missing chain', () => assert.strictEqual(deepGet(obj, 'a.b.c.d'), undefined));
});

// ---------------------------------------------------------------------------
// deepSet
// ---------------------------------------------------------------------------

describe('deepSet', () => {
  it('sets top-level key', () => {
    const o = {};
    deepSet(o, 'foo', 'bar');
    assert.strictEqual(o.foo, 'bar');
  });

  it('creates intermediate objects', () => {
    const o = {};
    deepSet(o, 'a.b.c', 99);
    assert.strictEqual(o.a.b.c, 99);
  });

  it('overwrites existing value', () => {
    const o = { a: { b: 1 } };
    deepSet(o, 'a.b', 2);
    assert.strictEqual(o.a.b, 2);
  });

  it('promotes scalar collision to {_value}', () => {
    const o = { server: 'localhost' };
    deepSet(o, 'server.port', 8080);
    assert.strictEqual(o.server._value, 'localhost');
    assert.strictEqual(o.server.port, 8080);
  });

  it('returns the mutated object', () => {
    const o = {};
    const ret = deepSet(o, 'k', 1);
    assert.strictEqual(ret, o);
  });
});

// ---------------------------------------------------------------------------
// deepDel
// ---------------------------------------------------------------------------

describe('deepDel', () => {
  it('deletes a top-level key', () => {
    const o = { a: 1, b: 2 };
    deepDel(o, 'a');
    assert.strictEqual(o.a, undefined);
    assert.strictEqual(o.b, 2);
  });

  it('deletes a nested key', () => {
    const o = { a: { b: { c: 3, d: 4 } } };
    deepDel(o, 'a.b.c');
    assert.strictEqual(o.a.b.c, undefined);
    assert.strictEqual(o.a.b.d, 4);
  });

  it('is safe when path does not exist', () => {
    const o = { a: 1 };
    assert.doesNotThrow(() => deepDel(o, 'x.y.z'));
    assert.deepStrictEqual(o, { a: 1 });
  });

  it('returns the mutated object', () => {
    const o = { a: 1 };
    const ret = deepDel(o, 'a');
    assert.strictEqual(ret, o);
  });
});

// ---------------------------------------------------------------------------
// hashFile
// ---------------------------------------------------------------------------

describe('hashFile', () => {
  it('produces a 64-char hex string', async (t) => {
    const tmpDir = await makeTmpDir('hash-');
    t.after(() => cleanDir(tmpDir));

    const f = tmpDir + '/test.txt';
    await fs.writeFile(f, 'hello world', 'utf8');
    const hash = await hashFile(f);
    assert.match(hash, /^[a-f0-9]{64}$/);
  });

  it('identical content produces identical hash', async (t) => {
    const tmpDir = await makeTmpDir('hash-');
    t.after(() => cleanDir(tmpDir));

    await fs.writeFile(tmpDir + '/a.txt', 'same', 'utf8');
    await fs.writeFile(tmpDir + '/b.txt', 'same', 'utf8');
    const [hA, hB] = await Promise.all([hashFile(tmpDir + '/a.txt'), hashFile(tmpDir + '/b.txt')]);
    assert.strictEqual(hA, hB);
  });

  it('different content produces different hash', async (t) => {
    const tmpDir = await makeTmpDir('hash-');
    t.after(() => cleanDir(tmpDir));

    await fs.writeFile(tmpDir + '/a.txt', 'aaa', 'utf8');
    await fs.writeFile(tmpDir + '/b.txt', 'bbb', 'utf8');
    const [hA, hB] = await Promise.all([hashFile(tmpDir + '/a.txt'), hashFile(tmpDir + '/b.txt')]);
    assert.notStrictEqual(hA, hB);
  });
});

// ---------------------------------------------------------------------------
// walkDir
// ---------------------------------------------------------------------------

describe('walkDir', () => {
  it('yields files in a flat directory', async (t) => {
    const tmpDir = await makeTmpDir('walk-');
    t.after(() => cleanDir(tmpDir));

    await fs.writeFile(tmpDir + '/a.txt', '');
    await fs.writeFile(tmpDir + '/b.txt', '');

    const results = [];
    for await (const p of walkDir(tmpDir, { filesOnly: true })) results.push(p);
    assert.strictEqual(results.length, 2);
  });

  it('does not recurse by default', async (t) => {
    const tmpDir = await makeTmpDir('walk-');
    t.after(() => cleanDir(tmpDir));

    await fs.mkdir(tmpDir + '/sub');
    await fs.writeFile(tmpDir + '/top.txt', '');
    await fs.writeFile(tmpDir + '/sub/nested.txt', '');

    const results = [];
    for await (const p of walkDir(tmpDir, { filesOnly: true })) results.push(p);
    assert.strictEqual(results.length, 1);
  });

  it('recurses when recursive: true', async (t) => {
    const tmpDir = await makeTmpDir('walk-');
    t.after(() => cleanDir(tmpDir));

    await fs.mkdir(tmpDir + '/sub');
    await fs.writeFile(tmpDir + '/top.txt', '');
    await fs.writeFile(tmpDir + '/sub/nested.txt', '');

    const results = [];
    for await (const p of walkDir(tmpDir, { filesOnly: true, recursive: true })) results.push(p);
    assert.strictEqual(results.length, 2);
  });

  it('ensureDir creates nested dirs', async (t) => {
    const tmpDir = await makeTmpDir('ensure-');
    t.after(() => cleanDir(tmpDir));

    const nested = tmpDir + '/a/b/c';
    await ensureDir(nested);
    const stat = await fs.stat(nested);
    assert.ok(stat.isDirectory());
  });
});
