import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { run, RESOURCES_DIR, stripAnsi } from './helpers.mjs';

const R = (rel) => path.join(RESOURCES_DIR, rel);

describe('env-diff — identical files', () => {
  it('reports identical when both files are the same', async () => {
    const { stdout, exitCode } = await run('env-diff.mjs', [R('env/dev.env'), R('env/dev.env')]);
    assert.strictEqual(exitCode, 0);
    assert.match(stripAnsi(stdout + ''), /identical/i);
  });
});

describe('env-diff — default table output', () => {
  it('shows keys only in A', async () => {
    const { stdout, exitCode } = await run('env-diff.mjs', [R('env/dev.env'), R('env/prod.env')]);
    assert.strictEqual(exitCode, 0);
    const out = stripAnsi(stdout);
    // DEBUG is in dev.env but not prod.env
    assert.match(out, /DEBUG/);
  });

  it('shows keys only in B', async () => {
    const { stdout } = await run('env-diff.mjs', [R('env/dev.env'), R('env/prod.env')]);
    const out = stripAnsi(stdout);
    // APP_URL is in prod.env but not dev.env
    assert.match(out, /APP_URL/);
  });

  it('shows changed keys', async () => {
    const { stdout } = await run('env-diff.mjs', [R('env/dev.env'), R('env/prod.env')]);
    const out = stripAnsi(stdout);
    // DB_HOST differs: localhost vs prod-server
    assert.match(out, /DB_HOST/);
  });

  it('masks values by default', async () => {
    const { stdout } = await run('env-diff.mjs', [R('env/dev.env'), R('env/prod.env')]);
    const out = stripAnsi(stdout);
    // Actual secret values should not appear, only masked form
    assert.ok(!out.includes('dev-secret'));
    assert.ok(!out.includes('prod-secret'));
    assert.match(out, /\*{4}/);
  });
});

describe('env-diff — --values flag', () => {
  it('shows actual values when --values is set', async () => {
    const { stdout } = await run('env-diff.mjs', ['--values', R('env/dev.env'), R('env/prod.env')]);
    const out = stripAnsi(stdout);
    assert.match(out, /localhost/);
    assert.match(out, /prod-server/);
  });
});

describe('env-diff — --output json', () => {
  it('outputs valid JSON with onlyInA/onlyInB/changed keys', async () => {
    const { stdout, exitCode } = await run('env-diff.mjs', [
      '-o', 'json',
      R('env/dev.env'), R('env/prod.env'),
    ]);
    assert.strictEqual(exitCode, 0);
    const result = JSON.parse(stdout);
    assert.ok('onlyInA' in result);
    assert.ok('onlyInB' in result);
    assert.ok('changed' in result);
    // DEBUG only in A
    assert.ok('DEBUG' in result.onlyInA);
    // APP_URL only in B
    assert.ok('APP_URL' in result.onlyInB);
    // DB_HOST changed
    assert.ok('DB_HOST' in result.changed);
  });

  it('json output with --values shows real values', async () => {
    const { stdout } = await run('env-diff.mjs', [
      '-o', 'json', '--values',
      R('env/dev.env'), R('env/prod.env'),
    ]);
    const result = JSON.parse(stdout);
    assert.strictEqual(result.changed.DB_HOST.a, 'localhost');
    assert.strictEqual(result.changed.DB_HOST.b, 'prod-server');
  });
});

describe('env-diff — --output csv', () => {
  it('outputs CSV with header and rows', async () => {
    const { stdout, exitCode } = await run('env-diff.mjs', [
      '-o', 'csv',
      R('env/dev.env'), R('env/prod.env'),
    ]);
    assert.strictEqual(exitCode, 0);
    assert.match(stdout, /^key,status,value_a,value_b/m);
    assert.match(stdout, /only_in_a|only_in_b|changed/);
  });
});

describe('env-diff — error cases', () => {
  it('missing file A → non-zero exit', async () => {
    const { exitCode, stderr } = await run('env-diff.mjs', ['/no/such/a.env', R('env/dev.env')]);
    assert.notStrictEqual(exitCode, 0);
    assert.match(stderr, /Cannot read/);
  });

  it('missing file B → non-zero exit', async () => {
    const { exitCode, stderr } = await run('env-diff.mjs', [R('env/dev.env'), '/no/such/b.env']);
    assert.notStrictEqual(exitCode, 0);
    assert.match(stderr, /Cannot read/);
  });
});
