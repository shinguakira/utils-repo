# JavaScript Performance Guide

Sources: V8 blog, Node.js core benchmarks, builder.io, NearForm, AppSignal, competitive programming communities.

---

## 1. V8 Engine Internals

### Hidden Classes (Shapes)

Every JS object has an internal **Hidden Class** that encodes which properties exist and their memory offsets.
When V8 sees the same hidden class at a call site every time, property access compiles to a direct pointer offset — C speed.

**What breaks hidden classes:**

| Action | Effect |
|---|---|
| `obj.a = 1; obj.b = 2` (sequential add) | Two class transitions instead of one |
| `delete obj.prop` | Object switches to **dictionary mode** (hash map) — inline caches stop working entirely |
| Different property order across instances | Every ordering creates its own class tree |

**What preserves hidden classes:**
```javascript
// SLOW — 3 hidden-class transitions
const o = {};
o.a = 1;
o.b = 2;
o.c = 3;

// FAST — 1 hidden class, all properties known at creation
const o = { a: 1, b: 2, c: 3 };
```

```javascript
// SLOW — delete forces dictionary mode
delete obj.bigData;

// FAST — releases value for GC, preserves hidden class
obj.bigData = null;
```

**Smi→Double transition trap (real React FiberNode cliff):**
```javascript
// Bad: field initialized as Smi (int), then gets a float — shape forks
this.actualStartTime = 0;            // Smi
this.actualStartTime = Date.now();   // → Double, shape fork!

// Fix: force Double from the start
this.actualStartTime = Number.NaN;   // already Double-typed
this.actualStartTime = 0;            // safe write into existing Double field
```
This single fix in React eliminated a **10× slowdown** for fiber-heavy renders (V8 blog).

---

### Inline Caching — Monomorphic / Polymorphic / Megamorphic

| IC State | Trigger | Relative cost | TurboFan |
|---|---|---|---|
| **Monomorphic** | Always same hidden class | 1× | Full optimization |
| **Polymorphic** | 2–4 classes | ~1.4× | Still optimizes |
| **Megamorphic** | ≥5 classes | ~3.5× | May refuse to optimize |

builder.io measured up to **60× regressions** from mono→megamorphic in hot loops.
Cause: mixing `{x, y}` and `{x, y, z}` objects in the same array processed by one function — different hidden classes.

---

### JIT Tiers: Ignition → Sparkplug → Maglev → TurboFan

```
Cold          Warm          Hot          Very hot
──────────────────────────────────────────────────
Ignition  →  Sparkplug  →  Maglev   →  TurboFan
(bytecode)  (baseline JIT) (mid-tier)  (peak optimizer)
```

- Functions called **once** stay in Ignition (interpreted) forever.
- Functions called ~100–1000 times with consistent types reach TurboFan.
- **Maglev (V8 117+, Dec 2023):** mid-tier — JetStream +8%, Speedometer +6%, energy −10%.
- **Deoptimization:** when TurboFan's assumptions are violated (wrong type, hidden class mismatch), it bails out to bytecode. Cost: 100–1000× for the deoptimized frame.

```bash
# See what's being optimized / deoptimized
node --trace-deopt --trace-opt script.js
```

---

## 2. Array Performance — Elements Kinds

V8 tracks 21 internal array types. The critical ones form a **one-way lattice** — you can only move toward more general (slower) kinds, never back:

```
PACKED_SMI_ELEMENTS          ← fastest; all integers, no holes
  ↓ push a float or -0
PACKED_DOUBLE_ELEMENTS        ← still fast; all numbers
  ↓ push any object/string
PACKED_ELEMENTS               ← general; ~2× slower
  ↓ read past end / arr[9]=x when length<9
HOLEY_*_ELEMENTS              ← worst; every access checks prototype chain
```

**Transitions are permanent.** Even if you fill every hole later, the array stays HOLEY.

```javascript
const a = [3, 2, 1, +0];   // PACKED_SMI
a.push(-0);                  // → PACKED_DOUBLE (-0 is a double!)

const b = new Array(100);   // HOLEY_SMI immediately — bad start!
// Never use new Array(n) if you'll iterate with forEach/map/filter

const c = [];               // starts with no kind — best
c.push(1); c.push(2);       // → PACKED_SMI ✓
```

**Fixing off-by-one reads gave 6× improvement on 10k-element arrays** (V8 blog) — an array read one slot past its end creates a HOLEY element on the first off-by-one.

---

## 3. Data Structure Choices

### Pre-allocate Arrays

```javascript
// Slow — triggers multiple internal resizes
const result = [];
for (let i = 0; i < n; i++) result.push(compute(i));

// Fast — no resizes; Chrome 125 benchmark: 3.2–3.7× faster
const result = new Array(n);
for (let i = 0; i < n; i++) result[i] = compute(i);

// Fastest for pure numbers
const result = new Float64Array(n);
for (let i = 0; i < n; i++) result[i] = compute(i);
```

### Typed Arrays vs Regular Arrays

| Scenario | Use |
|---|---|
| Math/DSP/simulation loops | `Float64Array` / `Int32Array` |
| Integer counters, DP tables | `Int32Array` |
| WASM / WebGL interop | Required TypedArray |
| Mixed / general data | Regular Array |

TypedArray = fixed type, fixed length, always contiguous memory. Regular `PACKED_DOUBLE` is close in modern V8, but TypedArray is the safe bet for numeric hot paths.

### Map vs Object

| Use case | Best |
|---|---|
| Fixed schema, known at write time | Object / class instance |
| Dynamic keys, frequent add/delete | **Map** |
| Frequent iteration over entries | **Map** (`Map` iteration is faster than `Object.entries`) |
| > ~8.3 million string keys | **Must use Map** — Object degrades catastrophically past its 23-bit limit |
| Non-string keys (object keys) | **Map** only |

`Map.delete()` is safe and fast. `delete obj.prop` triggers dictionary mode.

---

## 4. SMI (Small Integer) Optimization

- **Smi range (64-bit V8):** −1,073,741,824 to +1,073,741,823 (31-bit signed)
- Smis are stored as **tagged pointers** — no heap allocation, no GC pressure, direct CPU ALU
- Numbers outside this range → **HeapNumber** on the heap (allocation + GC)

```javascript
// Loop counter stays SMI — free
for (let i = 0; i < 1_000_000_000; i++) {}  // fine

// Loop counter overflows SMI → HeapNumber → deopt risk
for (let i = 0; i < 2_000_000_000; i++) {}  // careful — crosses 31-bit boundary
```

**Fast integer coercion (use carefully — behavior differs for negatives):**
```javascript
x | 0       // ToInt32 — truncates toward zero
x >>> 0     // ToUint32 — unsigned
~~x         // same as x | 0

// WARNING: Math.floor(-3.5) = -4, but (-3.5)|0 = -3 — different!
```

---

## 5. String Performance

### Concatenation

```javascript
// ≤10 parts: + or template literals are fine (V8 ropes)
const s = a + b + c;
const s = `${a}${b}${c}`;

// Hundreds/thousands of parts in a loop: push + join
const parts = [];
for (...) parts.push(piece);
const result = parts.join('');  // single allocation at the end
```

### Regex Performance

**Catastrophic backtracking — O(2^n) on non-matching input:**
```javascript
/(a+)+b/        // DANGEROUS — exponential
/(a|aa)+b/      // DANGEROUS — overlapping alternation
```

**Safe alternatives:**
```javascript
str.includes(x)                     // literal substring — always O(n)
str.indexOf(x) !== -1               // same; no regex overhead
str.startsWith(x)                   // anchored literal
/^literal-string$/                  // anchored regex won't backtrack
```

**Rule:** Prefer `includes`/`startsWith`/`endsWith` over regex for literal string tests.

---

## 6. Competitive Programming Patterns

### Buffer Output (Critical)

`console.log` is a synchronous write syscall. 1 million calls = 1 million syscalls.

**Measured:** 1M unbuffered `console.log` = **~19 s**. Same data buffered = **~3.5 s** (5.5× faster).

```javascript
// Pattern: collect all output, flush once at the end
const out = [];

// ... solve:
out.push(answer);

process.stdout.write(out.join('\n') + '\n');

// For very large output (streaming):
let buf = '';
for (let i = 0; i < n; i++) {
  buf += results[i] + '\n';
  if (buf.length > 65536) {       // flush every 64 KB
    process.stdout.write(buf);
    buf = '';
  }
}
if (buf) process.stdout.write(buf);
```

### Read stdin Efficiently

```javascript
// Competitive programming standard: read all at once
process.stdin.resume();
process.stdin.setEncoding('utf8');
let data = '';
process.stdin.on('data', d => data += d);
process.stdin.on('end', () => {
  const lines = data.split('\n');
  const [n, m] = lines[0].split(' ').map(Number);
  // ... solve
});
```

**Fast integer parser (avoids `split + map + Number` per line):**
```javascript
function readInts(line) {
  const res = []; let i = 0;
  while (i < line.length) {
    while (i < line.length && line[i] === ' ') i++;
    let num = 0;
    while (i < line.length && line.charCodeAt(i) >= 48)
      num = num * 10 + (line.charCodeAt(i++) - 48);
    res.push(num);
  }
  return res;
}
```

### Array.prototype.sort

V8 uses **TimSort** (stable, since Chrome 70). Up to **17× faster than QuickSort** on partially-sorted data.

```javascript
// Numeric sort — fast
arr.sort((a, b) => a - b);

// Safe for non-finite numbers
arr.sort((a, b) => (a > b) - (a < b));   // returns -1, 0, 1

// Expensive comparator? Use Schwartzian transform (compute key once)
arr.map((x, i) => [expensiveKey(x), i, x])
   .sort(([a], [b]) => a - b)
   .map(([,, x]) => x);
```

---

## 7. Node.js CLI / Server Specific

### readFileSync vs async for CLI tools

For CLI tools reading config/input files at startup: `readFileSync` is **6–7× faster** than async for small files.
Async dispatches through the libuv thread pool and event loop — overhead larger than the I/O for small files.

```javascript
// CLI startup — correct choice
const config = JSON.parse(require('fs').readFileSync('./config.json', 'utf8'));

// Server handler — always async (sync blocks all concurrent requests!)
const config = JSON.parse(await fs.promises.readFile('./config.json', 'utf8'));
```

### Single Executable Application (SEA) — Startup Speedup

```json
// sea-config.json
{
  "main": "bundle.js",
  "output": "sea-prep.blob",
  "useSnapshot": true,    // serialize V8 heap at build time
  "useCodeCache": true    // cache compiled bytecode
}
```

`useSnapshot` runs the main module at build time and serializes the V8 heap. At runtime, Node.js deserializes instead of compiling — **dramatically faster startup** for CLI tools.

### GC Tuning — Semi-Space Size

```bash
# Default 16 MB — optimized for memory, not throughput
node server.js

# 64 MB — ~70% fewer GC scavenges, ~75% less pause, +10% throughput (NearForm)
node --max-semi-space-size=64 server.js

# 128 MB → +20% throughput vs default; 256 MB → +27%
node --max-semi-space-size=256 server.js
```

### Worker Threads for CPU-Bound Work

```
Single-threaded fib(30) server:    ~1,341 req/s
New Worker per request:            ~1,341 req/s  (overhead cancels gains!)
Worker pool (reused workers):      ~7,459 req/s  (4× improvement)
Better algorithm (matrix expo):  ~478,176 req/s  ← algorithm > parallelism
```

```javascript
import workerpool from 'workerpool';
import os from 'os';

const pool = workerpool.pool('./compute.js', {
  maxWorkers: os.cpus().length - 1,
});

// Zero-copy data sharing between threads:
const sab = new SharedArrayBuffer(4 * n);
const view = new Int32Array(sab);
// pass sab via workerData — no clone, no copy
```

---

## 8. Garbage Collection

### Object Pooling

```javascript
class Pool {
  constructor(factory, size = 1000) {
    this.free = Array.from({ length: size }, factory);
    this._factory = factory;
  }
  acquire() { return this.free.pop() ?? this._factory(); }
  release(obj) { this.free.push(obj); }
}

const pool = new Pool(() => ({ x: 0, y: 0, vx: 0, vy: 0 }));

// Measured: 50 ms → 10 ms GC time with pooling (5× reduction in tight loops)
```

### Avoid Temporary Objects in Hot Paths

```javascript
// Bad: allocates a new {minX, maxX, minY, maxY} object on every call
function getBbox(entities) {
  return { minX: ..., maxX: ..., minY: ..., maxY: ... };
}

// Good: reuse a single result object
const _bbox = { minX: 0, maxX: 0, minY: 0, maxY: 0 };
function getBbox(entities) {
  _bbox.minX = ...; _bbox.maxX = ...; // update in-place
  return _bbox;    // only safe if caller uses synchronously
}
```

---

## 9. Benchmarking Correctly

### Warm Up Before Measuring

```javascript
// Wrong — measures JIT compilation time too
const t0 = performance.now();
for (let i = 0; i < 100; i++) fn(i);
console.log(performance.now() - t0);  // mixing Ignition + TurboFan

// Correct
for (let i = 0; i < 1000; i++) fn(i); // warm up to TurboFan
const t0 = performance.now();
for (let i = 0; i < 10000; i++) fn(i); // measure steady state
console.log(performance.now() - t0);
```

### Prevent Dead Code Elimination

```javascript
// TurboFan may eliminate a loop whose result is never used
let _sink;

function bench() {
  let sum = 0;
  for (let i = 0; i < 1e6; i++) sum += i;
  _sink = sum;    // make result observable — prevents elimination
}
```

### Use High-Resolution Timers

```javascript
performance.now()         // sub-ms, monotonic — use for benchmarks
Date.now()                // 1ms resolution, may go backward
process.hrtime.bigint()   // nanosecond precision
```

### Profiling

```bash
# CPU profile
node --prof script.js
node --prof-process isolate-*.log > analysis.txt

# Trace deoptimizations (find what's NOT getting optimized)
node --trace-deopt script.js

# See what TurboFan is optimizing
node --trace-opt script.js
```

---

## Quick Reference

| Do | Don't |
|---|---|
| `{a:1, b:2}` literal initialization | Sequential `obj.a=1; obj.b=2` in hot code |
| `obj.x = null` to release reference | `delete obj.prop` on plain objects |
| `new Array(n)` + index-assign | `[].push()` for pre-known-size arrays in hot code |
| `Map` for dynamic key-value stores | Plain objects as dynamic dictionaries |
| Buffer output, `process.stdout.write` once | `console.log` inside a tight loop |
| Warm up before timing | Measure cold/JIT-compilation time as "runtime" |
| `performance.now()` / `hrtime.bigint()` | `Date.now()` for sub-ms benchmarks |
| `Float64Array` / `Int32Array` for numbers | Mixed-type arrays in numeric hot paths |
| `readFileSync` for CLI startup reads | Async readFile for CLI initial file reads |
| `--max-semi-space-size=64` or higher | Accept 16 MB GC default for throughput-sensitive apps |
| Worker pool (reuse workers) | New `Worker` per request |
| Pre-allocate arrays: `new Array(n)` | Let arrays resize dynamically in perf-critical code |
| `str.includes(x)` for literal substring | Regex for literal substring tests |
| Schwartzian transform for expensive sort key | Compute key inside comparator every comparison |
