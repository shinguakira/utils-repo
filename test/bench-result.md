# JS vs Bundled JS vs Go vs Rust Performance Benchmark Report

| | |
|---|---|
| **Date** | 2026-04-03 09:46:28 UTC |
| **Platform** | win32 (10.0.19045) |
| **CPU** | Intel(R) Core(TM) i7-8700 CPU @ 3.20GHz × 12 |
| **Node.js** | v20.17.0 |
| **Iterations** | 30 per operation (3 warm-up + 27 measured, median reported) |
| **Runs** | 3 |

Fixtures used:
- **env**: 100-var `.env` file
- **CSV**: 1 000 rows × 5 columns
- **JSON**: 50-key nested object
- **PDF**: 5-page document (blank pages with page-number text)

## Run 1

| Operation | JS | BJS (bundled) | Go | Rust | BJS/JS | BJS/Go | BJS/Rust |
|---|---:|---:|---:|---:|---:|---:|---:|
| config-convert (100 vars) | 131.0 ms | 91.9 ms | 64.5 ms | 14.1 ms | **1.4x** | **0.70x** | **0.15x** |
| csv-json (1 000 rows × 5 cols) | 203.2 ms | 145.0 ms | 57.7 ms | 14.1 ms | **1.4x** | **0.40x** | **0.10x** |
| env-diff (80 shared + 20 changed) | 123.6 ms | 89.4 ms | 57.3 ms | 13.2 ms | **1.4x** | **0.64x** | **0.15x** |
| json-tool fmt (50 keys) | 124.4 ms | 93.6 ms | 56.2 ms | 11.4 ms | **1.3x** | **0.60x** | **0.12x** |
| json-tool merge (50 + 25 keys) | 124.9 ms | 93.4 ms | 57.3 ms | 13.8 ms | **1.3x** | **0.61x** | **0.15x** |
| pdf-split --per-file 1 (5 pages) | 428.8 ms | 186.3 ms | 83.5 ms | 21.6 ms | **2.3x** | **0.45x** | **0.12x** |
| dedup list (10 groups × 3 files) | 156.8 ms | 136.2 ms | 72.9 ms | 22.1 ms | **1.2x** | **0.54x** | **0.16x** |
| rename --dry-run --case lower (50) | 228.7 ms | 113.7 ms | 55.9 ms | 13.4 ms | **2.0x** | **0.49x** | **0.12x** |

**Total JS**: 1521 ms  |  **Total BJS**: 949 ms  |  **Total Go**: 505 ms  |  **Total Rust**: 124 ms  |  **Avg BJS/JS**: 1.5x  |  **Avg BJS/Go**: 0.55x

## Run 2

| Operation | JS | BJS (bundled) | Go | Rust | BJS/JS | BJS/Go | BJS/Rust |
|---|---:|---:|---:|---:|---:|---:|---:|
| config-convert (100 vars) | 124.3 ms | 89.7 ms | 61.0 ms | 13.5 ms | **1.4x** | **0.68x** | **0.15x** |
| csv-json (1 000 rows × 5 cols) | 181.1 ms | 131.1 ms | 59.4 ms | 15.1 ms | **1.4x** | **0.45x** | **0.12x** |
| env-diff (80 shared + 20 changed) | 123.4 ms | 88.8 ms | 55.5 ms | 12.1 ms | **1.4x** | **0.63x** | **0.14x** |
| json-tool fmt (50 keys) | 126.8 ms | 87.0 ms | 55.3 ms | 12.1 ms | **1.5x** | **0.64x** | **0.14x** |
| json-tool merge (50 + 25 keys) | 127.5 ms | 90.9 ms | 53.1 ms | 12.4 ms | **1.4x** | **0.58x** | **0.14x** |
| pdf-split --per-file 1 (5 pages) | 475.3 ms | 194.5 ms | 82.7 ms | 22.3 ms | **2.4x** | **0.43x** | **0.11x** |
| dedup list (10 groups × 3 files) | 153.2 ms | 125.5 ms | 63.0 ms | 19.0 ms | **1.2x** | **0.50x** | **0.15x** |
| rename --dry-run --case lower (50) | 216.0 ms | 117.6 ms | 56.3 ms | 12.1 ms | **1.8x** | **0.48x** | **0.10x** |

**Total JS**: 1528 ms  |  **Total BJS**: 925 ms  |  **Total Go**: 486 ms  |  **Total Rust**: 119 ms  |  **Avg BJS/JS**: 1.6x  |  **Avg BJS/Go**: 0.55x

## Run 3

| Operation | JS | BJS (bundled) | Go | Rust | BJS/JS | BJS/Go | BJS/Rust |
|---|---:|---:|---:|---:|---:|---:|---:|
| config-convert (100 vars) | 123.2 ms | 95.5 ms | 60.8 ms | 12.0 ms | **1.3x** | **0.64x** | **0.13x** |
| csv-json (1 000 rows × 5 cols) | 175.6 ms | 132.3 ms | 59.4 ms | 15.7 ms | **1.3x** | **0.45x** | **0.12x** |
| env-diff (80 shared + 20 changed) | 123.2 ms | 87.7 ms | 55.9 ms | 12.6 ms | **1.4x** | **0.64x** | **0.14x** |
| json-tool fmt (50 keys) | 142.0 ms | 102.0 ms | 60.0 ms | 13.5 ms | **1.4x** | **0.59x** | **0.13x** |
| json-tool merge (50 + 25 keys) | 128.4 ms | 88.8 ms | 55.3 ms | 11.9 ms | **1.4x** | **0.62x** | **0.13x** |
| pdf-split --per-file 1 (5 pages) | 433.9 ms | 201.8 ms | 78.8 ms | 21.3 ms | **2.2x** | **0.39x** | **0.11x** |
| dedup list (10 groups × 3 files) | 150.9 ms | 124.8 ms | 63.7 ms | 20.7 ms | **1.2x** | **0.51x** | **0.17x** |
| rename --dry-run --case lower (50) | 214.5 ms | 105.7 ms | 56.2 ms | 12.4 ms | **2.0x** | **0.53x** | **0.12x** |

**Total JS**: 1492 ms  |  **Total BJS**: 939 ms  |  **Total Go**: 490 ms  |  **Total Rust**: 120 ms  |  **Avg BJS/JS**: 1.5x  |  **Avg BJS/Go**: 0.55x

## Aggregate (median across all runs)

| Operation | JS | BJS (bundled) | Go | Rust | BJS/JS | BJS/Go | BJS/Rust |
|---|---:|---:|---:|---:|---:|---:|---:|
| config-convert (100 vars) | 124.3 ms | 91.9 ms | 61.0 ms | 13.5 ms | **1.4x** | **0.66x** | **0.15x** |
| csv-json (1 000 rows × 5 cols) | 181.1 ms | 132.3 ms | 59.4 ms | 15.1 ms | **1.4x** | **0.45x** | **0.11x** |
| env-diff (80 shared + 20 changed) | 123.4 ms | 88.8 ms | 55.9 ms | 12.6 ms | **1.4x** | **0.63x** | **0.14x** |
| json-tool fmt (50 keys) | 126.8 ms | 93.6 ms | 56.2 ms | 12.1 ms | **1.4x** | **0.60x** | **0.13x** |
| json-tool merge (50 + 25 keys) | 127.5 ms | 90.9 ms | 55.3 ms | 12.4 ms | **1.4x** | **0.61x** | **0.14x** |
| pdf-split --per-file 1 (5 pages) | 433.9 ms | 194.5 ms | 82.7 ms | 21.6 ms | **2.2x** | **0.43x** | **0.11x** |
| dedup list (10 groups × 3 files) | 153.2 ms | 125.5 ms | 63.7 ms | 20.7 ms | **1.2x** | **0.51x** | **0.16x** |
| rename --dry-run --case lower (50) | 216.0 ms | 113.7 ms | 56.2 ms | 12.4 ms | **1.9x** | **0.49x** | **0.11x** |

| Metric | Value |
|---|---|
| Average BJS/JS speedup (bundling gain) | **1.5x** |
| Average BJS/Go ratio | **0.55x** |
| Best BJS/JS speedup | **2.2x** — pdf-split --per-file 1 (5 pages) |
| Worst BJS/JS speedup | **1.2x** — dedup list (10 groups × 3 files) |
| Total JS time (sum) | 1486 ms |
| Total BJS time (sum) | 931 ms |
| Total Go time (sum) | 490 ms |
| Total Rust time (sum) | 120 ms |
| Overall BJS/JS speedup | **1.6x** |
| Overall BJS/Go ratio | **0.53x** |
| Overall BJS/Rust ratio | **0.13x** |

## Notes

- **JS** = original ESM source loaded via Node.js module system (~100–150 ms startup).
- **BJS** = esbuild-bundled CJS single file — eliminates multi-file ESM module resolution.
  Typically 20–40 ms faster per invocation than original JS.
- **Go** and **Rust** binary cold-start is ~2–5 ms each.
- BJS/JS ratio shows the gain from bundling alone (no algorithm change).
- BJS/Go and BJS/Rust ratios show how close bundled JS gets to native binaries.
