import ora, { type Ora } from 'ora';

/**
 * Create and start a spinner for long-running operations.
 * Returns an Ora instance that can be stopped with .succeed(), .fail(), etc.
 */
export function startSpinner(text: string): Ora {
  return ora({ text, spinner: 'dots' }).start();
}

/**
 * Run an async operation with a spinner.
 * Automatically succeeds on completion or fails on error.
 */
export async function withSpinner<T>(text: string, fn: () => Promise<T>): Promise<T> {
  const spinner = startSpinner(text);
  try {
    const result = await fn();
    spinner.succeed();
    return result;
  } catch (err) {
    spinner.fail();
    throw err;
  }
}
