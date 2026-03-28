/**
 * Backlink resolution for Obsidian wiki-links.
 *
 * Scans content for [[...]] references and validates them against known slugs.
 * If a name is ambiguous (appears in multiple categories), it is qualified.
 */

export interface BacklinkContext {
  /** All known slugs in the vault (filename without .md) */
  knownSlugs: Set<string>;
  /** Map from base name to qualified slugs, for disambiguation */
  nameToSlugs: Map<string, string[]>;
}

/**
 * Build a BacklinkContext from a set of known slugs.
 * Tracks which base names map to multiple slugs for disambiguation.
 */
export function buildBacklinkContext(knownSlugs: Set<string>): BacklinkContext {
  const nameToSlugs = new Map<string, string[]>();

  for (const slug of knownSlugs) {
    // Extract the base name from different slug patterns
    // For types/enums: the slug IS the name (e.g., "User", "UserRole")
    // For modules: the slug is a path (e.g., "src-lib-auth.server.ts")
    // For features: the slug is the feature name (e.g., "auth")
    const baseName = slug;
    const existing = nameToSlugs.get(baseName) ?? [];
    existing.push(slug);
    nameToSlugs.set(baseName, existing);
  }

  return { knownSlugs, nameToSlugs };
}

/**
 * Resolve all [[...]] wiki-links in content.
 * - If the target slug exists in knownSlugs, leave it as is.
 * - If the target does not exist, leave the link but it will be a broken link in Obsidian.
 *
 * This function does NOT modify existing valid links. It is primarily used
 * to validate that links are well-formed.
 */
export function resolveBacklinks(content: string, knownSlugs: Set<string>): string {
  // Match all [[...]] patterns
  return content.replace(/\[\[([^\]]+)\]\]/g, (_match, linkTarget: string) => {
    // If it already exists as-is, keep it
    if (knownSlugs.has(linkTarget)) {
      return `[[${linkTarget}]]`;
    }

    // Check if it matches with a type qualifier stripped
    // e.g., "User (type)" -> check if "User (type)" is a known slug
    const withoutQualifier = linkTarget.replace(/\s*\([^)]+\)\s*$/, '');
    if (withoutQualifier !== linkTarget && knownSlugs.has(withoutQualifier)) {
      return `[[${withoutQualifier}]]`;
    }

    // Leave as-is (will be a broken/unresolved link in Obsidian)
    return `[[${linkTarget}]]`;
  });
}

/**
 * Qualify a name if it is ambiguous across node types.
 * Returns "Name (type)" if ambiguous, otherwise just "Name".
 */
export function qualifyName(name: string, nodeType: string, ambiguousNames: Set<string>): string {
  if (ambiguousNames.has(name)) {
    return `${name} (${nodeType})`;
  }
  return name;
}

/**
 * Build a set of names that appear in multiple node type categories.
 */
export function findAmbiguousNames(
  entries: Array<{ name: string; type: string }>,
): Set<string> {
  const nameTypes = new Map<string, Set<string>>();
  for (const entry of entries) {
    const types = nameTypes.get(entry.name) ?? new Set();
    types.add(entry.type);
    nameTypes.set(entry.name, types);
  }

  const ambiguous = new Set<string>();
  for (const [name, types] of nameTypes) {
    if (types.size > 1) {
      ambiguous.add(name);
    }
  }
  return ambiguous;
}
