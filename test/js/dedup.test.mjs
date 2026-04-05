import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { run, makeTmpDir, cleanDir, stripAnsi } from './helpers.mjs';

/** Write identical-content files to dir. */
async function writeDups(dir, names, content = 'duplicate content') {
  for (const name of names) await fs.writeFile(path.join(dir, name), content);
}

describe('dedup — no duplicates', () => {
  it('reports "No duplicates found" when all files are unique', async (t) => {
    const dir = await makeTmpDir('dedup-');
    t.after(() => cleanDir(dir));

    await fs.writeFile(path.join(dir, 'a.txt'), 'content A');
    await fs.writeFile(path.join(dir, 'b.txt'), 'content B');
    await fs.writeFile(path.join(dir, 'c.txt'), 'content C');

    const { stdout, exitCode } = await run('dedup.mjs', [dir]);
    assert.strictEqual(exitCode, 0);
    assert.match(stripAnsi(stdout), /No duplicates/i);
  });
});

describe('dedup — detection', () => {
  it('detects two files with identical content', async (t) => {
    const dir = await makeTmpDir('dedup-');
    t.after(() => cleanDir(dir));

    await writeDups(dir, ['original.txt', 'copy.txt']);
    await fs.writeFile(path.join(dir, 'unique.txt'), 'unique');

    const { stdout, exitCode } = await run('dedup.mjs', [dir]);
    assert.strictEqual(exitCode, 0);
    const out = stripAnsi(stdout);
    // Should mention one group of duplicates
    assert.match(out, /1 duplicate group/i);
  });

  it('detects multiple groups of duplicates', async (t) => {
    const dir = await makeTmpDir('dedup-');
    t.after(() => cleanDir(dir));

    await writeDups(dir, ['g1a.txt', 'g1b.txt'], 'group 1');
    await writeDups(dir, ['g2a.txt', 'g2b.txt'], 'group 2');

    const { stdout } = await run('dedup.mjs', [dir]);
    const out = stripAnsi(stdout);
    assert.match(out, /2 duplicate group/i);
  });
});

describe('dedup — --action delete', () => {
  it('deletes duplicate files, keeps one', async (t) => {
    const dir = await makeTmpDir('dedup-');
    t.after(() => cleanDir(dir));

    await writeDups(dir, ['original.txt', 'copy1.txt', 'copy2.txt']);

    const { exitCode } = await run('dedup.mjs', [dir, '--action', 'delete']);
    assert.strictEqual(exitCode, 0);

    const remaining = await fs.readdir(dir);
    assert.strictEqual(remaining.length, 1); // only keeper remains
  });

  it('--dry-run does not delete anything', async (t) => {
    const dir = await makeTmpDir('dedup-');
    t.after(() => cleanDir(dir));

    await writeDups(dir, ['original.txt', 'copy.txt']);

    const { stdout, exitCode } = await run('dedup.mjs', [dir, '--action', 'delete', '--dry-run']);
    assert.strictEqual(exitCode, 0);
    assert.match(stripAnsi(stdout), /Dry run/i);

    const remaining = await fs.readdir(dir);
    assert.strictEqual(remaining.length, 2); // nothing deleted
  });
});

describe('dedup — --action move', () => {
  it('moves duplicates to --move-to dir', async (t) => {
    const dir     = await makeTmpDir('dedup-src-');
    const moveDir = await makeTmpDir('dedup-dst-');
    t.after(async () => { await cleanDir(dir); await cleanDir(moveDir); });

    await writeDups(dir, ['original.txt', 'copy.txt']);

    const { exitCode } = await run('dedup.mjs', [dir, '--action', 'move', '--move-to', moveDir]);
    assert.strictEqual(exitCode, 0);

    // Source dir has 1 file (the keeper)
    assert.strictEqual((await fs.readdir(dir)).length, 1);
    // Move dir has 1 file (the duplicate)
    assert.strictEqual((await fs.readdir(moveDir)).length, 1);
  });

  it('--action move without --move-to → non-zero exit', async (t) => {
    const dir = await makeTmpDir('dedup-');
    t.after(() => cleanDir(dir));

    await writeDups(dir, ['a.txt', 'b.txt']);
    const { exitCode, stderr } = await run('dedup.mjs', [dir, '--action', 'move']);
    assert.notStrictEqual(exitCode, 0);
    assert.match(stderr, /--move-to/);
  });
});

describe('dedup — keep strategies', () => {
  it('--keep last keeps the most recently modified file', async (t) => {
    const dir = await makeTmpDir('dedup-');
    t.after(() => cleanDir(dir));

    await fs.writeFile(path.join(dir, 'older.txt'), 'same');
    // Small delay so mtimes differ
    await new Promise(r => setTimeout(r, 50));
    await fs.writeFile(path.join(dir, 'newer.txt'), 'same');

    await run('dedup.mjs', [dir, '--action', 'delete', '--keep', 'last']);

    const remaining = await fs.readdir(dir);
    assert.strictEqual(remaining[0], 'newer.txt');
  });
});

describe('dedup — --recursive', () => {
  it('finds duplicates in subdirectories with -r', async (t) => {
    const dir = await makeTmpDir('dedup-');
    t.after(() => cleanDir(dir));

    await fs.mkdir(path.join(dir, 'sub'));
    await fs.writeFile(path.join(dir, 'original.txt'), 'same');
    await fs.writeFile(path.join(dir, 'sub', 'copy.txt'), 'same');

    const { stdout } = await run('dedup.mjs', [dir, '-r']);
    assert.match(stripAnsi(stdout), /1 duplicate group/i);
  });

  it('does not cross subdirectory boundary without -r', async (t) => {
    const dir = await makeTmpDir('dedup-');
    t.after(() => cleanDir(dir));

    await fs.mkdir(path.join(dir, 'sub'));
    await fs.writeFile(path.join(dir, 'original.txt'), 'same');
    await fs.writeFile(path.join(dir, 'sub', 'copy.txt'), 'same');

    // Without -r, sub/ is seen as a directory, not its files
    const { stdout } = await run('dedup.mjs', [dir]);
    assert.match(stripAnsi(stdout), /No duplicates/i);
  });
});

describe('dedup — --output report', () => {
  it('writes JSON report to file', async (t) => {
    const dir = await makeTmpDir('dedup-');
    t.after(() => cleanDir(dir));

    await writeDups(dir, ['a.txt', 'b.txt']);
    const reportFile = path.join(dir, 'report.json');

    await run('dedup.mjs', [dir, '--output', reportFile]);
    const report = JSON.parse(await fs.readFile(reportFile, 'utf8'));
    assert.ok(Array.isArray(report));
    assert.strictEqual(report.length, 1);
    assert.ok('hash' in report[0]);
    assert.ok('keeper' in report[0]);
    assert.ok('duplicates' in report[0]);
  });
});
