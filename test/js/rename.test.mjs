import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { run, setupRenameDir, cleanDir, makeTmpDir } from './helpers.mjs';

/** Assert a file exists in dir. */
async function exists(dir, name) {
  try { await fs.stat(path.join(dir, name)); return true; }
  catch { return false; }
}

describe('rename — find / replace', () => {
  it('literal find/replace renames matching files', async (t) => {
    const dir = await setupRenameDir();
    t.after(() => cleanDir(dir));

    const { exitCode } = await run('rename.mjs', [dir, '--find', 'IMG_', '--replace', 'photo-', '--files-only']);
    assert.strictEqual(exitCode, 0);

    assert.ok(await exists(dir, 'photo-001.txt'));
    assert.ok(await exists(dir, 'photo-002.txt'));
    assert.ok(await exists(dir, 'photo-003.txt'));
    assert.ok(!await exists(dir, 'IMG_001.txt'));
  });

  it('regex find/replace with capture group', async (t) => {
    const dir = await setupRenameDir();
    t.after(() => cleanDir(dir));

    // IMG_001.txt → shot-001.txt
    await run('rename.mjs', [dir, '--find', '/IMG_(\\d+)/', '--replace', 'shot-$1', '--files-only']);

    assert.ok(await exists(dir, 'shot-001.txt'));
    assert.ok(await exists(dir, 'shot-002.txt'));
    assert.ok(await exists(dir, 'shot-003.txt'));
  });

  it('find without replace removes the matched substring', async (t) => {
    const dir = await setupRenameDir();
    t.after(() => cleanDir(dir));

    await run('rename.mjs', [dir, '--find', 'IMG_', '--files-only']);

    assert.ok(await exists(dir, '001.txt'));
    assert.ok(await exists(dir, '002.txt'));
    assert.ok(await exists(dir, '003.txt'));
  });
});

describe('rename — prefix / suffix', () => {
  it('adds prefix to all files', async (t) => {
    const dir = await setupRenameDir();
    t.after(() => cleanDir(dir));

    await run('rename.mjs', [dir, '--prefix', '2024_', '--files-only']);

    assert.ok(await exists(dir, '2024_IMG_001.txt'));
    assert.ok(await exists(dir, '2024_IMG_002.txt'));
  });

  it('adds suffix before extension', async (t) => {
    const dir = await setupRenameDir();
    t.after(() => cleanDir(dir));

    // --suffix applies to every file in the dir; just verify the result on one known file
    await run('rename.mjs', [dir, '--suffix', '_bak', '--files-only']);

    assert.ok(await exists(dir, 'IMG_001_bak.txt'));
    assert.ok(await exists(dir, 'IMG_002_bak.txt'));
    assert.ok(!await exists(dir, 'IMG_001.txt'));
  });
});

describe('rename — extension replacement', () => {
  it('replaces extension with --ext', async (t) => {
    const dir = await setupRenameDir();
    t.after(() => cleanDir(dir));

    await run('rename.mjs', [dir, '--find', 'IMG_001', '--replace', 'IMG_001', '--ext', '.md', '--files-only']);
    // targets that change: only IMG_001.txt → IMG_001.md
    assert.ok(await exists(dir, 'IMG_001.md'));
    assert.ok(!await exists(dir, 'IMG_001.txt'));
  });

  it('ext without leading dot is accepted', async (t) => {
    const dir = await setupRenameDir();
    t.after(() => cleanDir(dir));

    await run('rename.mjs', [dir, '--find', 'IMG_002', '--replace', 'IMG_002', '--ext', 'log', '--files-only']);
    assert.ok(await exists(dir, 'IMG_002.log'));
  });
});

describe('rename — case transforms', () => {
  it('--case lower lowercases names', async (t) => {
    const dir = await setupRenameDir();
    t.after(() => cleanDir(dir));

    await run('rename.mjs', [dir, '--find', 'Hello_World', '--replace', 'Hello_World', '--case', 'lower', '--files-only']);
    // After rename the file is stored as hello_world.txt.
    // On Windows NTFS (case-insensitive) stat() returns true for either case —
    // so we only assert the lowercase name is reachable, not that the old name fails.
    assert.ok(await exists(dir, 'hello_world.txt'));
    // readdir reports the lowercased name now
    const entries = await fs.readdir(dir);
    assert.ok(entries.includes('hello_world.txt'));
  });

  it('--case upper uppercases names', async (t) => {
    const dir = await setupRenameDir();
    t.after(() => cleanDir(dir));

    await run('rename.mjs', [dir, '--find', 'old-name-file', '--replace', 'old-name-file', '--case', 'upper', '--files-only']);
    assert.ok(await exists(dir, 'OLD-NAME-FILE.txt'));
  });

  it('--case kebab converts to kebab-case', async (t) => {
    const dir = await setupRenameDir();
    t.after(() => cleanDir(dir));

    await run('rename.mjs', [dir, '--find', 'some_snake_case_file', '--replace', 'some_snake_case_file', '--case', 'kebab', '--files-only']);
    assert.ok(await exists(dir, 'some-snake-case-file.txt'));
  });

  it('--case camel converts to camelCase', async (t) => {
    const dir = await setupRenameDir();
    t.after(() => cleanDir(dir));

    await run('rename.mjs', [dir, '--find', 'some_snake_case_file', '--replace', 'some_snake_case_file', '--case', 'camel', '--files-only']);
    assert.ok(await exists(dir, 'someSnakeCaseFile.txt'));
  });

  it('--case snake converts to snake_case', async (t) => {
    const dir = await setupRenameDir();
    t.after(() => cleanDir(dir));

    await run('rename.mjs', [dir, '--find', 'Hello_World', '--replace', 'Hello_World', '--case', 'snake', '--files-only']);
    assert.ok(await exists(dir, 'hello_world.txt'));
  });
});

describe('rename — numbering', () => {
  it('--number adds sequential numeric prefix to all files', async (t) => {
    // Use a dedicated dir with exactly 3 files to get predictable counts
    const dir = await makeTmpDir('num-');
    t.after(() => cleanDir(dir));

    await fs.writeFile(path.join(dir, 'IMG_001.txt'), '');
    await fs.writeFile(path.join(dir, 'IMG_002.txt'), '');
    await fs.writeFile(path.join(dir, 'IMG_003.txt'), '');

    await run('rename.mjs', [dir, '--find', 'IMG_', '--replace', '', '--number', '--files-only']);

    const entries = await fs.readdir(dir);
    const numbered = entries.filter(e => /^\d{3}-/.test(e));
    assert.strictEqual(numbered.length, 3);
    // Each renamed file should match the pattern NNN-NNN.txt
    assert.ok(numbered.every(e => /^\d{3}-\d{3}\.txt$/.test(e)));
  });

  it('--number-pad and --number-start are respected', async (t) => {
    // Use a dedicated dir with exactly 1 file so counter = 0 maps to number-start
    const dir = await makeTmpDir('num-');
    t.after(() => cleanDir(dir));

    await fs.writeFile(path.join(dir, 'IMG_001.txt'), '');

    await run('rename.mjs', [dir, '--find', 'IMG_001', '--replace', '', '--number', '--number-start', '10', '--number-pad', '4', '--files-only']);

    assert.ok(await exists(dir, '0010-.txt'));
  });
});

describe('rename — dry-run', () => {
  it('--dry-run does not rename any files', async (t) => {
    const dir = await setupRenameDir();
    t.after(() => cleanDir(dir));

    const { stdout, exitCode } = await run('rename.mjs', [dir, '--find', 'IMG_', '--replace', 'photo-', '--dry-run', '--files-only']);
    assert.strictEqual(exitCode, 0);
    assert.match(stdout, /Dry run/);

    // Original files must still exist
    assert.ok(await exists(dir, 'IMG_001.txt'));
    assert.ok(await exists(dir, 'IMG_002.txt'));
    assert.ok(!await exists(dir, 'photo-001.txt'));
  });
});

describe('rename — scope flags', () => {
  it('--files-only does not rename subdirectory', async (t) => {
    const dir = await setupRenameDir();
    t.after(() => cleanDir(dir));

    await run('rename.mjs', [dir, '--find', 'sub', '--replace', 'renamed_sub', '--files-only']);

    // The 'sub' directory must still be called 'sub'
    assert.ok(await exists(dir, 'sub'));
    assert.ok(!await exists(dir, 'renamed_sub'));
  });

  it('--recursive renames files in subdirectories', async (t) => {
    const dir = await setupRenameDir();
    t.after(() => cleanDir(dir));

    await run('rename.mjs', [dir, '--find', 'nested_file', '--replace', 'renamed_nested', '--recursive', '--files-only']);

    assert.ok(await exists(path.join(dir, 'sub'), 'renamed_nested.txt'));
    assert.ok(!await exists(path.join(dir, 'sub'), 'nested_file.txt'));
  });
});

describe('rename — error cases', () => {
  it('non-existent path → non-zero exit', async () => {
    const { exitCode, stderr } = await run('rename.mjs', ['/no/such/dir', '--find', 'x', '--replace', 'y']);
    assert.notStrictEqual(exitCode, 0);
    assert.match(stderr, /not found/i);
  });
});
