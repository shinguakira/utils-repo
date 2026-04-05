import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { promises as fs } from 'node:fs';
import { run, RESOURCES_DIR, makeTmpDir, cleanDir } from './helpers.mjs';

const R = (rel) => path.join(RESOURCES_DIR, rel);

describe('config-convert — .env parsing', () => {
  it('converts basic .env to nested JSON', async () => {
    const { stdout, exitCode } = await run('config-convert.mjs', [R('env/basic.env')]);
    assert.strictEqual(exitCode, 0);
    const result = JSON.parse(stdout);
    assert.strictEqual(result.DB_HOST, 'localhost');
    assert.strictEqual(result.DB_PORT, 5432);
    assert.strictEqual(result.APP_NAME, 'MyApp');
  });

  it('infers boolean, integer, float, and array types', async () => {
    const { stdout, exitCode } = await run('config-convert.mjs', [R('env/typed.env')]);
    assert.strictEqual(exitCode, 0);
    const result = JSON.parse(stdout);
    assert.strictEqual(result.DEBUG,   true);
    assert.strictEqual(result.VERBOSE, false);
    assert.strictEqual(result.PORT,    8080);
    assert.strictEqual(result.RATIO,   3.14);
    assert.deepStrictEqual(result.TAGS, ['alpha', 'beta', 'gamma']);
    assert.strictEqual(result.NAME,    'plain-string');
  });

  it('strips surrounding double and single quotes from values', async () => {
    const { stdout, exitCode } = await run('config-convert.mjs', [R('env/quoted.env')]);
    assert.strictEqual(exitCode, 0);
    const result = JSON.parse(stdout);
    assert.strictEqual(result.SINGLE, 'hello world');
    assert.strictEqual(result.DOUBLE, 'hello world');
    assert.strictEqual(result.HAS_EQUALS, 'key=value=extra');
  });

  it('includes comments with --comments flag', async () => {
    const { stdout, exitCode } = await run('config-convert.mjs', ['--comments', R('env/comments.env')]);
    assert.strictEqual(exitCode, 0);
    const result = JSON.parse(stdout);
    assert.ok(Array.isArray(result.__comments__));
    assert.ok(result.__comments__.includes('Database configuration'));
    assert.ok(result.__comments__.includes('Port number'));
  });

  it('omits comments without --comments flag', async () => {
    const { stdout, exitCode } = await run('config-convert.mjs', [R('env/comments.env')]);
    assert.strictEqual(exitCode, 0);
    const result = JSON.parse(stdout);
    assert.strictEqual(result.__comments__, undefined);
  });

  it('keeps all values as strings with --no-infer', async () => {
    const { stdout, exitCode } = await run('config-convert.mjs', ['--no-infer', R('env/typed.env')]);
    assert.strictEqual(exitCode, 0);
    const result = JSON.parse(stdout);
    assert.strictEqual(typeof result.DEBUG,   'string');
    assert.strictEqual(typeof result.PORT,    'string');
    assert.strictEqual(typeof result.VERBOSE, 'string');
  });

  it('produces flat output with --flat', async () => {
    const { stdout, exitCode } = await run('config-convert.mjs', ['--flat', R('env/basic.env')]);
    assert.strictEqual(exitCode, 0);
    const result = JSON.parse(stdout);
    // Keys must exist at top level, not nested
    assert.strictEqual(result.DB_HOST, 'localhost');
    assert.strictEqual(typeof result, 'object');
  });

  it('writes output to file with -o', async (t) => {
    const tmpDir = await makeTmpDir('cc-');
    t.after(() => cleanDir(tmpDir));

    const outFile = path.join(tmpDir, 'out.json');
    const { exitCode } = await run('config-convert.mjs', [R('env/basic.env'), '-o', outFile]);
    assert.strictEqual(exitCode, 0);

    const content = JSON.parse(await fs.readFile(outFile, 'utf8'));
    assert.strictEqual(content.DB_HOST, 'localhost');
  });

  it('exits non-zero for missing file', async () => {
    const { exitCode, stderr } = await run('config-convert.mjs', ['/no/such/file.env']);
    assert.notStrictEqual(exitCode, 0);
    assert.match(stderr, /Cannot read/);
  });
});

describe('config-convert — .properties parsing', () => {
  it('converts .properties to deeply nested JSON', async () => {
    const { stdout, exitCode } = await run('config-convert.mjs', [R('properties/application.properties')]);
    assert.strictEqual(exitCode, 0);
    const result = JSON.parse(stdout);
    assert.strictEqual(result.spring.datasource.username, 'admin');
    assert.strictEqual(result.spring.jpa['show-sql'],     false);
    assert.strictEqual(result.server.port,                8080);
    assert.strictEqual(result.app.version,                '1.0.0');
  });

  it('detects Spring profile from filename', async () => {
    const { stdout, exitCode } = await run('config-convert.mjs', [R('properties/application-dev.properties')]);
    assert.strictEqual(exitCode, 0);
    const result = JSON.parse(stdout);
    assert.strictEqual(result.__profile__, 'dev');
  });

  it('no __profile__ for application.properties', async () => {
    const { stdout, exitCode } = await run('config-convert.mjs', [R('properties/application.properties')]);
    assert.strictEqual(exitCode, 0);
    const result = JSON.parse(stdout);
    assert.strictEqual(result.__profile__, undefined);
  });

  it('overrides profile with -p flag', async () => {
    const { stdout, exitCode } = await run('config-convert.mjs', ['-p', 'staging', R('properties/application.properties')]);
    assert.strictEqual(exitCode, 0);
    const result = JSON.parse(stdout);
    assert.strictEqual(result.__profile__, 'staging');
  });
});
