/**
 * Shared test helpers.
 * All paths are computed from import.meta.url so cwd does not matter.
 */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const execFileAsync = promisify(execFile);

/** Absolute path to the js/ utilities directory */
export const UTILS_DIR = fileURLToPath(new URL('../../js', import.meta.url));

/** Absolute path to test/js/resources/ */
export const RESOURCES_DIR = fileURLToPath(new URL('./resources', import.meta.url));

/**
 * Run a utility script as a child process.
 * Returns { stdout, stderr, exitCode }.
 * Colors are disabled via NO_COLOR=1 so assertions work on plain text.
 */
export async function run(scriptName, args = [], extraEnv = {}) {
  const scriptPath = path.join(UTILS_DIR, scriptName);
  try {
    const { stdout, stderr } = await execFileAsync(
      process.execPath,
      [scriptPath, ...args.map(String)],
      {
        encoding: 'utf8',
        env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0', ...extraEnv },
      }
    );
    return { stdout, stderr, exitCode: 0 };
  } catch (err) {
    return {
      stdout: err.stdout ?? '',
      stderr: err.stderr ?? '',
      exitCode: typeof err.code === 'number' ? err.code : 1,
    };
  }
}

/** Strip ANSI escape codes from a string. */
export const stripAnsi = (str) => str.replace(/\x1B\[[0-9;]*m/g, '');

/** Create a unique temporary directory. */
export async function makeTmpDir(prefix = 'jsutils-test-') {
  return fs.mkdtemp(path.join(os.tmpdir(), prefix));
}

/** Recursively copy src directory to dst. */
export async function copyDir(src, dst) {
  await fs.mkdir(dst, { recursive: true });
  const entries = await fs.readdir(src, { withFileTypes: true });
  for (const entry of entries) {
    const s = path.join(src, entry.name);
    const d = path.join(dst, entry.name);
    if (entry.isDirectory()) await copyDir(s, d);
    else await fs.copyFile(s, d);
  }
}

/** Remove a directory recursively (safe no-op if missing). */
export async function cleanDir(dir) {
  await fs.rm(dir, { recursive: true, force: true });
}

/** List basenames of entries in a directory (sorted). */
export async function listDir(dir, recursive = false) {
  const names = [];
  const entries = await fs.readdir(dir, { withFileTypes: true });
  for (const e of entries) {
    names.push(e.name);
    if (recursive && e.isDirectory()) {
      const sub = await listDir(path.join(dir, e.name), true);
      names.push(...sub.map(n => path.join(e.name, n)));
    }
  }
  return names.sort();
}

/**
 * Create a multi-page test PDF using pdf-lib (loaded from test/js/node_modules).
 * Returns a Uint8Array of PDF bytes.
 */
export async function createTestPdf(numPages) {
  const { PDFDocument, StandardFonts, rgb } = await import('pdf-lib');
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 1; i <= numPages; i++) {
    const page = doc.addPage([612, 792]);
    page.drawText(`Page ${i} of ${numPages}`, {
      x: 50, y: 742, size: 24, font, color: rgb(0, 0, 0),
    });
  }
  return doc.save();
}

/**
 * Write a multi-page test PDF to a file. Returns the file path.
 */
export async function writeTestPdf(dir, numPages, name = 'test.pdf') {
  const bytes = await createTestPdf(numPages);
  const outPath = path.join(dir, name);
  await fs.writeFile(outPath, bytes);
  return outPath;
}

/** Shortcut: fresh tmp dir with rename resources copied into it. */
export async function setupRenameDir() {
  const tmpDir = await makeTmpDir('rename-');
  await copyDir(path.join(RESOURCES_DIR, 'rename'), tmpDir);
  return tmpDir;
}
