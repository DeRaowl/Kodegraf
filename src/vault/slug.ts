/**
 * Slug utilities for converting file paths and names to Obsidian vault slugs.
 */

/**
 * Convert a file path to a vault slug.
 * Replaces `/` with `-`, keeps dots and other characters.
 *
 * @example
 * toSlug('src/lib/auth.server.ts') // => 'src-lib-auth.server.ts'
 */
export function toSlug(filePath: string): string {
  return filePath.replace(/\//g, '-');
}

/**
 * Create an Obsidian wiki-link from a name.
 *
 * @example
 * toVaultLink('src-lib-auth.server.ts') // => '[[src-lib-auth.server.ts]]'
 */
export function toVaultLink(name: string): string {
  return `[[${name}]]`;
}
