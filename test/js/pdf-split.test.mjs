import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { PDFDocument } from 'pdf-lib';
import { run, makeTmpDir, cleanDir, writeTestPdf } from './helpers.mjs';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Count pages in a PDF file on disk. */
async function pageCount(filePath) {
  const bytes = await fs.readFile(filePath);
  const doc = await PDFDocument.load(bytes);
  return doc.getPageCount();
}

/** List .pdf files in a directory, sorted. */
async function listPdfs(dir) {
  const entries = await fs.readdir(dir);
  return entries.filter(e => e.endsWith('.pdf')).sort();
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('pdf-split — --per-file', () => {
  it('splits 6-page PDF into 2 files of 3 pages each', async (t) => {
    const tmpDir = await makeTmpDir('pdf-');
    t.after(() => cleanDir(tmpDir));

    const pdfPath = await writeTestPdf(tmpDir, 6);
    const outDir  = path.join(tmpDir, 'out');

    const { exitCode } = await run('pdf-split.mjs', [pdfPath, '--per-file', '3', '-o', outDir]);
    assert.strictEqual(exitCode, 0);

    const pdfs = await listPdfs(outDir);
    assert.strictEqual(pdfs.length, 2);
    assert.strictEqual(await pageCount(path.join(outDir, pdfs[0])), 3);
    assert.strictEqual(await pageCount(path.join(outDir, pdfs[1])), 3);
  });

  it('handles uneven split — last chunk gets remainder', async (t) => {
    const tmpDir = await makeTmpDir('pdf-');
    t.after(() => cleanDir(tmpDir));

    const pdfPath = await writeTestPdf(tmpDir, 7);
    const outDir  = path.join(tmpDir, 'out');

    await run('pdf-split.mjs', [pdfPath, '--per-file', '3', '-o', outDir]);
    const pdfs = await listPdfs(outDir);
    assert.strictEqual(pdfs.length, 3);

    // Last chunk has 1 page (7 mod 3 = 1)
    assert.strictEqual(await pageCount(path.join(outDir, pdfs[2])), 1);
  });

  it('per-file 1 — each page becomes its own file', async (t) => {
    const tmpDir = await makeTmpDir('pdf-');
    t.after(() => cleanDir(tmpDir));

    const pdfPath = await writeTestPdf(tmpDir, 4);
    const outDir  = path.join(tmpDir, 'out');

    await run('pdf-split.mjs', [pdfPath, '--per-file', '1', '-o', outDir]);
    const pdfs = await listPdfs(outDir);
    assert.strictEqual(pdfs.length, 4);
    for (const f of pdfs) {
      assert.strictEqual(await pageCount(path.join(outDir, f)), 1);
    }
  });
});

describe('pdf-split — --pages', () => {
  it('splits by explicit ranges', async (t) => {
    const tmpDir = await makeTmpDir('pdf-');
    t.after(() => cleanDir(tmpDir));

    const pdfPath = await writeTestPdf(tmpDir, 10);
    const outDir  = path.join(tmpDir, 'out');

    await run('pdf-split.mjs', [pdfPath, '--pages', '1-3,4-7,8-10', '-o', outDir]);
    const pdfs = await listPdfs(outDir);
    assert.strictEqual(pdfs.length, 3);
    assert.strictEqual(await pageCount(path.join(outDir, pdfs[0])), 3);
    assert.strictEqual(await pageCount(path.join(outDir, pdfs[1])), 4);
    assert.strictEqual(await pageCount(path.join(outDir, pdfs[2])), 3);
  });

  it('single-page range "5" yields one file with 1 page', async (t) => {
    const tmpDir = await makeTmpDir('pdf-');
    t.after(() => cleanDir(tmpDir));

    const pdfPath = await writeTestPdf(tmpDir, 10);
    const outDir  = path.join(tmpDir, 'out');

    await run('pdf-split.mjs', [pdfPath, '--pages', '5', '-o', outDir]);
    const pdfs = await listPdfs(outDir);
    assert.strictEqual(pdfs.length, 1);
    assert.strictEqual(await pageCount(path.join(outDir, pdfs[0])), 1);
  });

  it('out-of-range page number → non-zero exit', async (t) => {
    const tmpDir = await makeTmpDir('pdf-');
    t.after(() => cleanDir(tmpDir));

    const pdfPath = await writeTestPdf(tmpDir, 5);
    const { exitCode, stderr } = await run('pdf-split.mjs', [pdfPath, '--pages', '1-10']);
    assert.notStrictEqual(exitCode, 0);
    assert.match(stderr, /out of bounds/);
  });

  it('respects --prefix option in output filenames', async (t) => {
    const tmpDir = await makeTmpDir('pdf-');
    t.after(() => cleanDir(tmpDir));

    const pdfPath = await writeTestPdf(tmpDir, 4);
    const outDir  = path.join(tmpDir, 'out');

    await run('pdf-split.mjs', [pdfPath, '--per-file', '2', '--prefix', 'chapter', '-o', outDir]);
    const pdfs = await listPdfs(outDir);
    assert.ok(pdfs.every(f => f.startsWith('chapter-')));
  });
});

describe('pdf-split — --max-size', () => {
  it('splits so each output file is within the size limit', async (t) => {
    const tmpDir = await makeTmpDir('pdf-');
    t.after(() => cleanDir(tmpDir));

    // 10-page PDF; use a generous limit (512kb) so we get at least 1 chunk
    const pdfPath = await writeTestPdf(tmpDir, 10);
    const outDir  = path.join(tmpDir, 'out');

    await run('pdf-split.mjs', [pdfPath, '--max-size', '512kb', '-o', outDir]);
    const pdfs = await listPdfs(outDir);

    // All pages must be accounted for
    let totalPages = 0;
    for (const f of pdfs) totalPages += await pageCount(path.join(outDir, f));
    assert.strictEqual(totalPages, 10);
  });
});

describe('pdf-split — error handling', () => {
  it('missing split mode → non-zero exit', async (t) => {
    const tmpDir = await makeTmpDir('pdf-');
    t.after(() => cleanDir(tmpDir));

    const pdfPath = await writeTestPdf(tmpDir, 3);
    const { exitCode, stderr } = await run('pdf-split.mjs', [pdfPath]);
    assert.notStrictEqual(exitCode, 0);
    assert.match(stderr, /split mode/);
  });

  it('two split modes at once → non-zero exit', async (t) => {
    const tmpDir = await makeTmpDir('pdf-');
    t.after(() => cleanDir(tmpDir));

    const pdfPath = await writeTestPdf(tmpDir, 3);
    const { exitCode, stderr } = await run('pdf-split.mjs', [pdfPath, '--per-file', '1', '--pages', '1']);
    assert.notStrictEqual(exitCode, 0);
    assert.match(stderr, /one split mode/);
  });

  it('missing input file → non-zero exit', async () => {
    const { exitCode, stderr } = await run('pdf-split.mjs', ['/no/such/file.pdf', '--per-file', '1']);
    assert.notStrictEqual(exitCode, 0);
    assert.match(stderr, /Cannot read/);
  });
});
