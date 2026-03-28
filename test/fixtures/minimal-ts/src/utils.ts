/**
 * Shared utility functions.
 */

/** Standard date format used across the application. */
export const DATE_FORMAT = 'YYYY-MM-DD HH:mm:ss';

/** Maximum number of retry attempts for transient failures. */
export const MAX_RETRIES = 3;

/**
 * Format a Date object into a human-readable string.
 */
export function formatDate(date: Date): string {
  return date.toISOString().replace('T', ' ').slice(0, 19);
}

/**
 * Generate a random identifier with the given prefix.
 */
export function generateId(prefix: string): string {
  const random = Math.random().toString(36).substring(2, 10);
  return `${prefix}_${random}`;
}

/**
 * Sleep for the given number of milliseconds.
 */
export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
