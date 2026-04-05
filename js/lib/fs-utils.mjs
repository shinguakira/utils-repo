import { createReadStream, promises as fs } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';

// ---------------------------------------------------------------------------
// Directory walking
// ---------------------------------------------------------------------------

/**
 * Async generator that yields absolute file paths under `dir`.
 * @param {string} dir
 * @param {{ recursive?: boolean, filesOnly?: boolean, dirsOnly?: boolean }} opts
 */
export async function* walkDir(dir, { recursive = false, filesOnly = false, dirsOnly = false } = {}) {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!filesOnly) yield full;
      if (recursive) yield* walkDir(full, { recursive, filesOnly, dirsOnly });
    } else if (entry.isFile()) {
      if (!dirsOnly) yield full;
    }
  }
}

// ---------------------------------------------------------------------------
// File size helpers
// ---------------------------------------------------------------------------

/** Parse a human-readable size string like "10mb", "500kb", "2gb" to bytes. */
export function parseSize(str) {
  const m = String(str).trim().toLowerCase().match(/^(\d+(?:\.\d+)?)\s*(b|kb|mb|gb|tb)?$/);
  if (!m) throw new Error(`Invalid size: "${str}"`);
  const n = parseFloat(m[1]);
  const units = { b: 1, kb: 1024, mb: 1024 ** 2, gb: 1024 ** 3, tb: 1024 ** 4 };
  return Math.round(n * (units[m[2] ?? 'b'] ?? 1));
}

/** Return the byte size of a file. */
export async function fileSize(filePath) {
  return (await fs.stat(filePath)).size;
}

// ---------------------------------------------------------------------------
// Directory creation
// ---------------------------------------------------------------------------

/** Create directory (and parents) if it does not exist. */
export async function ensureDir(dir) {
  await fs.mkdir(dir, { recursive: true });
}

// ---------------------------------------------------------------------------
// File hashing
// ---------------------------------------------------------------------------

/** Compute SHA-256 hex digest of a file via streaming. */
export function hashFile(filePath) {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    createReadStream(filePath)
      .on('data', chunk => hash.update(chunk))
      .on('end',  ()    => resolve(hash.digest('hex')))
      .on('error', reject);
  });
}

// ---------------------------------------------------------------------------
// Deep object helpers (used by config-convert and json-tool)
// ---------------------------------------------------------------------------

/**
 * Get a value at a dotted key path, e.g. deepGet(obj, 'a.b.c').
 * Returns undefined if any intermediate key is missing.
 */
export function deepGet(obj, dotPath) {
  if (!dotPath) return obj;
  return dotPath.split('.').reduce((cur, key) => cur?.[key], obj);
}

/**
 * Set a value at a dotted key path, creating intermediate objects as needed.
 * If an intermediate key already holds a scalar, it is promoted to { _value: scalar }.
 */
export function deepSet(obj, dotPath, value) {
  const keys = dotPath.split('.');
  let cur = obj;
  for (let i = 0; i < keys.length - 1; i++) {
    const key = keys[i];
    if (cur[key] === undefined || cur[key] === null) {
      cur[key] = {};
    } else if (typeof cur[key] !== 'object' || Array.isArray(cur[key])) {
      // Promote scalar to object
      cur[key] = { _value: cur[key] };
    }
    cur = cur[key];
  }
  cur[keys[keys.length - 1]] = value;
  return obj;
}

/**
 * Delete a key at a dotted path. Does nothing if the path doesn't exist.
 */
export function deepDel(obj, dotPath) {
  const keys = dotPath.split('.');
  let cur = obj;
  for (let i = 0; i < keys.length - 1; i++) {
    cur = cur?.[keys[i]];
    if (typeof cur !== 'object' || cur === null) return obj;
  }
  delete cur?.[keys[keys.length - 1]];
  return obj;
}
