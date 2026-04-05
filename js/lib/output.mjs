import chalk from 'chalk';

export const info    = (msg) => console.log(chalk.cyan('[i] ') + msg);
export const success = (msg) => console.log(chalk.green('[ok] ') + msg);
export const warn    = (msg) => console.warn(chalk.yellow('[!] ') + msg);
export const error   = (msg) => console.error(chalk.red('[x] ') + msg);

/**
 * Print a simple padded text table to stdout.
 * @param {string[]} headers
 * @param {string[][]} rows
 */
export function printTable(headers, rows) {
  const cols = headers.length;
  const widths = headers.map((h, i) =>
    Math.max(h.length, ...rows.map(r => String(r[i] ?? '').length))
  );

  const line = (cells) =>
    cells.map((c, i) => String(c ?? '').padEnd(widths[i])).join('  ');

  const parts = [
    chalk.bold(line(headers)),
    widths.map(w => '-'.repeat(w)).join('  '),
  ];
  for (const row of rows) parts.push(line(row));
  process.stdout.write(parts.join('\n') + '\n');
}
