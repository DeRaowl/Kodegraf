/**
 * Output formatter — shared formatting for all CLI commands.
 * Supports three modes: terminal (colored), JSON, and quiet.
 */

import chalk from 'chalk';

export interface FormatterOptions {
  json?: boolean;
  quiet?: boolean;
}

export class Formatter {
  private readonly isJson: boolean;
  private readonly isQuiet: boolean;
  private collected: unknown[] = [];

  constructor(options: FormatterOptions = {}) {
    this.isJson = options.json ?? false;
    this.isQuiet = options.quiet ?? false;
  }

  /**
   * Render a table with headers and rows.
   * In JSON mode, collects as array of objects.
   * In quiet mode, prints tab-separated values without headers.
   * In terminal mode, prints aligned columns with colored headers.
   */
  table(headers: string[], rows: string[][]): void {
    if (this.isJson) {
      const objects = rows.map(row => {
        const obj: Record<string, string> = {};
        headers.forEach((h, i) => {
          obj[h] = row[i] ?? '';
        });
        return obj;
      });
      this.collected.push(...objects);
      return;
    }

    if (this.isQuiet) {
      for (const row of rows) {
        console.log(row.join('\t'));
      }
      return;
    }

    // Terminal mode: aligned columns
    if (rows.length === 0) {
      console.log(chalk.dim('  (no results)'));
      return;
    }

    const colWidths = headers.map((h, i) => {
      const maxDataWidth = rows.reduce((max, row) => Math.max(max, (row[i] ?? '').length), 0);
      return Math.max(h.length, maxDataWidth);
    });

    const headerLine = headers.map((h, i) => chalk.bold(h.padEnd(colWidths[i]))).join('  ');
    const separator = colWidths.map(w => chalk.dim('-'.repeat(w))).join('  ');

    console.log(headerLine);
    console.log(separator);
    for (const row of rows) {
      const line = row.map((cell, i) => (cell ?? '').padEnd(colWidths[i])).join('  ');
      console.log(line);
    }
  }

  /**
   * Render a tree with a label and children.
   */
  tree(label: string, children: string[]): void {
    if (this.isJson) {
      this.collected.push({ label, children });
      return;
    }

    if (this.isQuiet) {
      console.log(label);
      for (const child of children) {
        console.log(child);
      }
      return;
    }

    console.log(chalk.bold(label));
    for (let i = 0; i < children.length; i++) {
      const isLast = i === children.length - 1;
      const prefix = isLast ? '  \u2514\u2500\u2500 ' : '  \u251C\u2500\u2500 ';
      console.log(chalk.dim(prefix) + children[i]);
    }
  }

  /**
   * Print a heading.
   */
  heading(text: string): void {
    if (this.isJson || this.isQuiet) return;
    console.log('');
    console.log(chalk.blue.bold(text));
    console.log(chalk.blue('='.repeat(text.length)));
  }

  /**
   * Print a success message.
   */
  success(text: string): void {
    if (this.isJson) return;
    if (this.isQuiet) return;
    console.log(chalk.green(text));
  }

  /**
   * Print a warning message.
   */
  warning(text: string): void {
    if (this.isJson) {
      // Warnings go to stderr even in JSON mode
      console.error(chalk.yellow(`Warning: ${text}`));
      return;
    }
    if (this.isQuiet) {
      console.error(text);
      return;
    }
    console.log(chalk.yellow(`Warning: ${text}`));
  }

  /**
   * Print an error message.
   */
  error(text: string): void {
    if (this.isJson) {
      console.error(chalk.red(`Error: ${text}`));
      return;
    }
    if (this.isQuiet) {
      console.error(text);
      return;
    }
    console.error(chalk.red(`Error: ${text}`));
  }

  /**
   * Output raw data — used primarily in JSON mode as the final flush.
   * In terminal/quiet modes, does nothing.
   */
  raw(data: unknown): void {
    if (this.isJson) {
      console.log(JSON.stringify(data, null, 2));
    }
  }

  /**
   * Print a list of items.
   */
  list(items: string[]): void {
    if (this.isJson) {
      this.collected.push(...items);
      return;
    }

    if (this.isQuiet) {
      for (const item of items) {
        console.log(item);
      }
      return;
    }

    for (const item of items) {
      console.log(`  ${chalk.dim('\u2022')} ${item}`);
    }
  }

  /**
   * Print key-value pairs.
   */
  keyValue(pairs: [string, string][]): void {
    if (this.isJson) {
      const obj: Record<string, string> = {};
      for (const [k, v] of pairs) {
        obj[k] = v;
      }
      this.collected.push(obj);
      return;
    }

    if (this.isQuiet) {
      for (const [k, v] of pairs) {
        console.log(`${k}\t${v}`);
      }
      return;
    }

    const maxKeyLen = pairs.reduce((max, [k]) => Math.max(max, k.length), 0);
    for (const [k, v] of pairs) {
      console.log(`  ${chalk.cyan(k.padEnd(maxKeyLen))}  ${v}`);
    }
  }

  /**
   * Flush collected data as JSON. Call this at the end of a command in JSON mode.
   */
  flush(wrapper?: string): void {
    if (!this.isJson) return;
    if (this.collected.length === 0) return;

    if (wrapper) {
      console.log(JSON.stringify({ [wrapper]: this.collected }, null, 2));
    } else {
      console.log(JSON.stringify(this.collected, null, 2));
    }
    this.collected = [];
  }

  /**
   * Get collected items (for testing or custom JSON output).
   */
  getCollected(): unknown[] {
    return this.collected;
  }
}
