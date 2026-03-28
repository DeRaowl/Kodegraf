/**
 * enum-value check — validates enum member access (e.g., `UserRole.ADMIN`).
 */

import type { Tree } from 'web-tree-sitter';
import type { Graph } from '../../core/graph.js';
import type { KodegrafConfig } from '../../core/config.js';
import type { CheckResult } from '../types.js';
import { bestMatch } from '../../utils/fuzzy.js';

/**
 * Find member expressions like `EnumName.Value` in the AST. Look up the enum
 * node by name in the graph. Parse its metadata.members array. Check if the
 * accessed value is in the members list. If not, FAIL with suggestion.
 */
export function checkEnumValue(
  graph: Graph,
  filePath: string,
  tree: Tree,
  source: string,
  config: KodegrafConfig,
): CheckResult[] {
  const results: CheckResult[] = [];
  const severity = config.check.severity['enum-value'];
  const root = tree.rootNode;

  // Build a lookup of all enum nodes in the graph: name → member names
  const allEnums = graph.getNodesByType('enum');
  const enumMap = new Map<string, string[]>();
  for (const enumNode of allEnums) {
    const metadata = JSON.parse(enumNode.metadata || '{}');
    const members: Array<{ name: string; value?: string }> = metadata.members ?? [];
    enumMap.set(enumNode.name, members.map(m => m.name));
  }

  if (enumMap.size === 0) return results;

  // Find all member_expression nodes
  const memberExprs = root.descendantsOfType('member_expression');

  for (const expr of memberExprs) {
    if (!expr) continue;

    const objectNode = expr.childForFieldName('object');
    const propertyNode = expr.childForFieldName('property');
    if (!objectNode || !propertyNode) continue;

    // Only handle simple identifier objects (not chained like a.b.c)
    if (objectNode.type !== 'identifier') continue;

    const enumName = objectNode.text;
    const memberName = propertyNode.text;
    const line = expr.startPosition.row + 1;

    // Check if this identifier is a known enum
    const validMembers = enumMap.get(enumName);
    if (!validMembers) continue;

    if (validMembers.includes(memberName)) {
      results.push({
        checkId: 'enum-value',
        severity,
        status: 'pass',
        file: filePath,
        line,
        message: `Enum value '${enumName}.${memberName}' is valid`,
      });
    } else {
      const suggestion = bestMatch(memberName, validMembers);
      results.push({
        checkId: 'enum-value',
        severity,
        status: 'fail',
        file: filePath,
        line,
        message: `Enum '${enumName}' does not have member '${memberName}'. Valid members: ${validMembers.join(', ')}`,
        suggestion: suggestion ? `Did you mean '${enumName}.${suggestion}'?` : undefined,
      });
    }
  }

  return results;
}
