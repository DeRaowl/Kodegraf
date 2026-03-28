/**
 * type-field check — validates field access on typed objects (best-effort).
 */

import type { Tree } from 'web-tree-sitter';
import type { Graph } from '../../core/graph.js';
import type { KodegrafConfig } from '../../core/config.js';
import type { CheckResult } from '../types.js';
import { bestMatch } from '../../utils/fuzzy.js';

/**
 * Find property access like `obj.fieldName` where the object might be typed.
 * This is best-effort: check if the field name exists on any matching
 * type/interface node. WARN if not found.
 *
 * We look at member expressions where the object is a simple identifier,
 * and check if the field name appears on any interface or type node.
 * This catches cases like `user.nonExistentField` where User is an interface.
 */
export function checkTypeField(
  graph: Graph,
  filePath: string,
  tree: Tree,
  source: string,
  config: KodegrafConfig,
): CheckResult[] {
  const results: CheckResult[] = [];
  const severity = config.check.severity['type-field'];
  const root = tree.rootNode;

  // Build a lookup of all fields across all interfaces and types
  const allInterfaces = graph.getNodesByType('interface');
  const allTypes = graph.getNodesByType('type');
  const typeNodes = [...allInterfaces, ...allTypes];

  // Map from type name → field names
  const typeFieldMap = new Map<string, string[]>();
  const allFieldNames = new Set<string>();

  for (const typeNode of typeNodes) {
    const metadata = JSON.parse(typeNode.metadata || '{}');
    const fields: string[] = metadata.fields ?? [];
    typeFieldMap.set(typeNode.name, fields);
    for (const f of fields) allFieldNames.add(f);
  }

  if (typeFieldMap.size === 0) return results;

  // Collect type annotations from variable declarations
  // Map variable name → type name (best-effort from `const x: TypeName = ...`)
  const varTypeMap = new Map<string, string>();
  const varDeclarators = root.descendantsOfType('variable_declarator');
  for (const vd of varDeclarators) {
    if (!vd) continue;
    const nameNode = vd.childForFieldName('name');
    if (!nameNode) continue;

    // Look for type annotation
    const typeAnnotation = vd.namedChildren.find(c => c?.type === 'type_annotation');
    if (!typeAnnotation) continue;

    const typeIdent = typeAnnotation.namedChildren.find(
      c => c?.type === 'type_identifier',
    );
    if (typeIdent && typeFieldMap.has(typeIdent.text)) {
      varTypeMap.set(nameNode.text, typeIdent.text);
    }
  }

  // Also check function params with type annotations
  const params = root.descendantsOfType('required_parameter')
    .concat(root.descendantsOfType('optional_parameter'));
  for (const param of params) {
    if (!param) continue;
    const nameNode = param.childForFieldName('pattern') ?? param.childForFieldName('name');
    if (!nameNode) continue;

    const typeAnnotation = param.namedChildren.find(c => c?.type === 'type_annotation');
    if (!typeAnnotation) continue;

    const typeIdent = typeAnnotation.namedChildren.find(
      c => c?.type === 'type_identifier',
    );
    if (typeIdent && typeFieldMap.has(typeIdent.text)) {
      varTypeMap.set(nameNode.text, typeIdent.text);
    }
  }

  if (varTypeMap.size === 0) return results;

  // Find member_expression nodes where object is a typed variable
  const memberExprs = root.descendantsOfType('member_expression');

  for (const expr of memberExprs) {
    if (!expr) continue;

    const objectNode = expr.childForFieldName('object');
    const propertyNode = expr.childForFieldName('property');
    if (!objectNode || !propertyNode) continue;
    if (objectNode.type !== 'identifier') continue;

    const typeName = varTypeMap.get(objectNode.text);
    if (!typeName) continue;

    const fieldName = propertyNode.text;
    const fields = typeFieldMap.get(typeName);
    if (!fields) continue;

    const line = expr.startPosition.row + 1;

    if (!fields.includes(fieldName)) {
      const suggestion = bestMatch(fieldName, fields);
      results.push({
        checkId: 'type-field',
        severity,
        status: 'fail',
        file: filePath,
        line,
        message: `Field '${fieldName}' does not exist on type '${typeName}'. Known fields: ${fields.join(', ')}`,
        suggestion: suggestion ? `Did you mean '${suggestion}'?` : undefined,
      });
    }
  }

  return results;
}
