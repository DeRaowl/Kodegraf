/**
 * TypeScript / JavaScript AST extractor.
 *
 * Walks a tree-sitter AST and extracts ExtractedNode and ExtractedEdge records
 * for functions, classes, interfaces, type aliases, enums, constants, imports,
 * exports, and (best-effort) call edges.
 */

import { dirname, posix } from 'node:path';
import type { Tree, Node as SyntaxNode } from 'web-tree-sitter';
import type { ExtractedNode, ExtractedEdge } from '../types.js';

// ── Helpers ─────────────────────────────────────────────────────────────

/** Build a qualified name in the form `filePath::symbolName`. */
function qname(filePath: string, symbolName: string): string {
  return `${filePath}::${symbolName}`;
}

/** Module-level qualified name — just the file path itself. */
function moduleQname(filePath: string): string {
  return filePath;
}

/**
 * Resolve a relative import specifier (e.g. `'./models'` or `'./auth.js'`)
 * to a path relative to the project root, using the importing file's path.
 *
 * We strip the leading quote characters and any `.js` / `.mjs` extension so
 * the result is an extensionless relative path like `src/models`.
 */
export function resolveImportSource(importSource: string, importerFilePath: string): string {
  // Strip quotes
  const raw = importSource.replace(/^['"]|['"]$/g, '');

  if (!raw.startsWith('.')) {
    // External / bare specifier — keep as-is
    return raw;
  }

  const dir = dirname(importerFilePath);
  // posix.join normalises `./` and `../` correctly
  const resolved = posix.join(dir, raw);

  // Remove trailing .js / .mjs / .cjs / .ts / .tsx etc. so we have a canonical path
  return resolved.replace(/\.(js|mjs|cjs|ts|tsx|jsx)$/, '');
}

/**
 * Determine visibility of a node: if it (or its direct parent) is an
 * `export_statement`, the symbol is exported; otherwise private.
 */
function visibility(node: SyntaxNode): 'export' | 'private' {
  if (node.parent?.type === 'export_statement') return 'export';
  return 'private';
}

/** Check if a function_declaration has the `async` keyword. */
function isAsync(funcNode: SyntaxNode): boolean {
  for (const child of funcNode.children) {
    if (child && !child.isNamed && child.type === 'async') return true;
  }
  return false;
}

/** Extract parameter names from a formal_parameters node. */
function extractParams(paramsNode: SyntaxNode | null): string[] {
  if (!paramsNode) return [];
  const result: string[] = [];
  for (const child of paramsNode.namedChildren) {
    if (!child) continue;
    if (child.type === 'required_parameter' || child.type === 'optional_parameter') {
      const nameNode = child.childForFieldName('pattern') ?? child.childForFieldName('name');
      if (nameNode) {
        result.push(nameNode.text);
      } else {
        // For simple identifiers the first named child is the identifier
        const id = child.namedChildren.find(c => c?.type === 'identifier');
        if (id) result.push(id.text);
      }
    } else if (child.type === 'identifier') {
      result.push(child.text);
    }
  }
  return result;
}

/** Extract the text of a type_annotation node (without the leading `:`). */
function extractReturnType(funcNode: SyntaxNode): string | undefined {
  const typeAnnotation = funcNode.childForFieldName('return_type');
  if (typeAnnotation) return typeAnnotation.text.replace(/^:\s*/, '');

  // Fallback: look for a direct type_annotation child after formal_parameters
  for (const child of funcNode.namedChildren) {
    if (child?.type === 'type_annotation') {
      return child.text.replace(/^:\s*/, '');
    }
  }
  return undefined;
}

/** Extract field names from an interface_body or object_type. */
function extractFields(bodyNode: SyntaxNode | null): string[] {
  if (!bodyNode) return [];
  const fields: string[] = [];
  for (const child of bodyNode.namedChildren) {
    if (!child) continue;
    if (child.type === 'property_signature' || child.type === 'method_signature') {
      const nameNode = child.childForFieldName('name');
      if (nameNode) fields.push(nameNode.text);
    }
  }
  return fields;
}

/** Extract method names from a class_body. */
function extractMethods(bodyNode: SyntaxNode | null): string[] {
  if (!bodyNode) return [];
  const methods: string[] = [];
  for (const child of bodyNode.namedChildren) {
    if (!child) continue;
    if (child.type === 'method_definition') {
      const nameNode = child.childForFieldName('name');
      if (nameNode) methods.push(nameNode.text);
    }
  }
  return methods;
}

/** Extract enum member names and optional values. */
function extractEnumMembers(bodyNode: SyntaxNode | null): Array<{ name: string; value?: string }> {
  if (!bodyNode) return [];
  const members: Array<{ name: string; value?: string }> = [];
  for (const child of bodyNode.namedChildren) {
    if (!child) continue;
    if (child.type === 'enum_assignment') {
      const nameNode = child.childForFieldName('name');
      if (nameNode) {
        // The value is the second named child (after property_identifier)
        const valueNode = child.namedChildren.find(
          (c) => c && c.type !== 'property_identifier',
        );
        members.push({
          name: nameNode.text,
          value: valueNode?.text,
        });
      }
    } else if (child.type === 'property_identifier') {
      // Enum member without assignment
      members.push({ name: child.text });
    }
  }
  return members;
}

// ── Main extraction ─────────────────────────────────────────────────────

export function extractTypeScript(
  tree: Tree,
  filePath: string,
  source: string,
): { nodes: ExtractedNode[]; edges: ExtractedEdge[] } {
  const nodes: ExtractedNode[] = [];
  const edges: ExtractedEdge[] = [];

  const root = tree.rootNode;
  const lang = 'typescript';

  // 1. Create the module node
  const moduleNode: ExtractedNode = {
    type: 'module',
    name: filePath,
    qualifiedName: moduleQname(filePath),
    filePath,
    startLine: 1,
    endLine: root.endPosition.row + 1,
    language: lang,
    visibility: 'export',
    metadata: {},
  };
  nodes.push(moduleNode);

  // 2. Walk top-level statements
  for (const child of root.namedChildren) {
    if (!child) continue;
    processTopLevel(child, filePath, nodes, edges);
  }

  // 3. Best-effort call edges: find all call_expression nodes in the file
  const callExpressions = root.descendantsOfType('call_expression');
  for (const call of callExpressions) {
    if (!call) continue;
    const fnNode = call.childForFieldName('function');
    if (!fnNode) continue;

    // Only handle simple identifiers for now (not member expressions)
    if (fnNode.type === 'identifier') {
      const callerQname = moduleQname(filePath);
      edges.push({
        sourceQualifiedName: callerQname,
        sourceType: 'module',
        targetQualifiedName: fnNode.text,
        targetType: 'function',
        edgeType: 'calls',
        confidence: 0.7,
      });
    }
  }

  // 4. Also capture `new X(...)` as calls
  const newExpressions = root.descendantsOfType('new_expression');
  for (const newExpr of newExpressions) {
    if (!newExpr) continue;
    const ctorNode = newExpr.childForFieldName('constructor');
    if (ctorNode && ctorNode.type === 'identifier') {
      edges.push({
        sourceQualifiedName: moduleQname(filePath),
        sourceType: 'module',
        targetQualifiedName: ctorNode.text,
        targetType: 'class',
        edgeType: 'calls',
        confidence: 0.7,
      });
    }
  }

  return { nodes, edges };
}

// ── Statement processors ────────────────────────────────────────────────

function processTopLevel(
  node: SyntaxNode,
  filePath: string,
  nodes: ExtractedNode[],
  edges: ExtractedEdge[],
): void {
  switch (node.type) {
    case 'export_statement':
      processExportStatement(node, filePath, nodes, edges);
      break;
    case 'import_statement':
      processImportStatement(node, filePath, edges);
      break;
    case 'function_declaration':
      processFunctionDeclaration(node, filePath, nodes, edges);
      break;
    case 'class_declaration':
      processClassDeclaration(node, filePath, nodes, edges);
      break;
    case 'interface_declaration':
      processInterfaceDeclaration(node, filePath, nodes, edges);
      break;
    case 'type_alias_declaration':
      processTypeAliasDeclaration(node, filePath, nodes, edges);
      break;
    case 'enum_declaration':
      processEnumDeclaration(node, filePath, nodes, edges);
      break;
    case 'lexical_declaration':
      processLexicalDeclaration(node, filePath, nodes, edges);
      break;
    default:
      // Ignore expression_statement, comments, etc.
      break;
  }
}

function processExportStatement(
  node: SyntaxNode,
  filePath: string,
  nodes: ExtractedNode[],
  edges: ExtractedEdge[],
): void {
  // Re-export: `export { X, Y } from './module'`
  const exportClause = node.namedChildren.find((c) => c?.type === 'export_clause');
  const sourceString = node.namedChildren.find((c) => c?.type === 'string');

  if (exportClause && sourceString) {
    // This is a re-export statement
    const sourceModule = resolveImportSource(sourceString.text, filePath);
    const specifiers = exportClause.namedChildren.filter(
      (c) => c?.type === 'export_specifier',
    );
    for (const spec of specifiers) {
      if (!spec) continue;
      const nameNode = spec.childForFieldName('name');
      const name = nameNode?.text ?? spec.text;
      edges.push({
        sourceQualifiedName: moduleQname(filePath),
        sourceType: 'module',
        targetQualifiedName: `${sourceModule}::${name}`,
        targetType: 'unknown',
        edgeType: 'exports',
        metadata: { name, from: sourceModule },
      });
    }
    return;
  }

  // Export wrapping a declaration: `export function/class/interface/type/enum/const ...`
  for (const child of node.namedChildren) {
    if (!child) continue;
    switch (child.type) {
      case 'function_declaration':
        processFunctionDeclaration(child, filePath, nodes, edges);
        break;
      case 'class_declaration':
        processClassDeclaration(child, filePath, nodes, edges);
        break;
      case 'interface_declaration':
        processInterfaceDeclaration(child, filePath, nodes, edges);
        break;
      case 'type_alias_declaration':
        processTypeAliasDeclaration(child, filePath, nodes, edges);
        break;
      case 'enum_declaration':
        processEnumDeclaration(child, filePath, nodes, edges);
        break;
      case 'lexical_declaration':
        processLexicalDeclaration(child, filePath, nodes, edges);
        break;
      default:
        break;
    }
  }
}

function processImportStatement(
  node: SyntaxNode,
  filePath: string,
  edges: ExtractedEdge[],
): void {
  const sourceString = node.namedChildren.find((c) => c?.type === 'string');
  if (!sourceString) return;

  const sourceModule = resolveImportSource(sourceString.text, filePath);

  // Collect imported names
  const importClause = node.namedChildren.find((c) => c?.type === 'import_clause');
  if (!importClause) return;

  const namedImports = importClause.namedChildren.find(
    (c) => c?.type === 'named_imports',
  );

  if (namedImports) {
    const specifiers = namedImports.namedChildren.filter(
      (c) => c?.type === 'import_specifier',
    );
    const names = specifiers
      .filter((s): s is SyntaxNode => s !== null)
      .map((s) => {
        const nameNode = s.childForFieldName('name');
        return nameNode?.text ?? s.text;
      });

    edges.push({
      sourceQualifiedName: moduleQname(filePath),
      sourceType: 'module',
      targetQualifiedName: moduleQname(sourceModule),
      targetType: 'module',
      edgeType: 'imports',
      metadata: { names, source: sourceModule },
    });
  } else {
    // Default import or namespace import
    const defaultImport = importClause.namedChildren.find(
      (c) => c?.type === 'identifier',
    );
    const namespaceImport = importClause.namedChildren.find(
      (c) => c?.type === 'namespace_import',
    );
    const name = defaultImport?.text ?? namespaceImport?.text ?? 'default';
    edges.push({
      sourceQualifiedName: moduleQname(filePath),
      sourceType: 'module',
      targetQualifiedName: moduleQname(sourceModule),
      targetType: 'module',
      edgeType: 'imports',
      metadata: { names: [name], source: sourceModule },
    });
  }
}

function processFunctionDeclaration(
  node: SyntaxNode,
  filePath: string,
  nodes: ExtractedNode[],
  edges: ExtractedEdge[],
): void {
  const nameNode = node.childForFieldName('name');
  if (!nameNode) return;
  const name = nameNode.text;

  const params = extractParams(
    node.childForFieldName('parameters') ??
    node.namedChildren.find((c) => c?.type === 'formal_parameters') ?? null,
  );
  const returnType = extractReturnType(node);
  const async = isAsync(node);
  const vis = visibility(node);

  const extracted: ExtractedNode = {
    type: 'function',
    name,
    qualifiedName: qname(filePath, name),
    filePath,
    startLine: node.startPosition.row + 1,
    endLine: node.endPosition.row + 1,
    language: 'typescript',
    visibility: vis,
    metadata: {
      params,
      ...(returnType ? { returnType } : {}),
      async,
    },
  };
  nodes.push(extracted);

  // contains edge: module → function
  edges.push({
    sourceQualifiedName: moduleQname(filePath),
    sourceType: 'module',
    targetQualifiedName: qname(filePath, name),
    targetType: 'function',
    edgeType: 'contains',
  });
}

function processClassDeclaration(
  node: SyntaxNode,
  filePath: string,
  nodes: ExtractedNode[],
  edges: ExtractedEdge[],
): void {
  const nameNode = node.childForFieldName('name') ??
    node.namedChildren.find((c) => c?.type === 'type_identifier');
  if (!nameNode) return;
  const name = nameNode.text;
  const vis = visibility(node);

  // Heritage: extends and implements
  const heritage = node.namedChildren.find((c) => c?.type === 'class_heritage');
  const extendsNames: string[] = [];
  const implementsNames: string[] = [];

  if (heritage) {
    const extendsClauses = heritage.namedChildren.filter(
      (c) => c?.type === 'extends_clause',
    );
    for (const clause of extendsClauses) {
      if (!clause) continue;
      for (const child of clause.namedChildren) {
        if (child && (child.type === 'identifier' || child.type === 'type_identifier')) {
          extendsNames.push(child.text);
        }
      }
    }
    const implementsClauses = heritage.namedChildren.filter(
      (c) => c?.type === 'implements_clause',
    );
    for (const clause of implementsClauses) {
      if (!clause) continue;
      for (const child of clause.namedChildren) {
        if (child && (child.type === 'identifier' || child.type === 'type_identifier')) {
          implementsNames.push(child.text);
        }
      }
    }
  }

  const body = node.namedChildren.find((c) => c?.type === 'class_body');
  const methods = extractMethods(body ?? null);

  const extracted: ExtractedNode = {
    type: 'class',
    name,
    qualifiedName: qname(filePath, name),
    filePath,
    startLine: node.startPosition.row + 1,
    endLine: node.endPosition.row + 1,
    language: 'typescript',
    visibility: vis,
    metadata: {
      methods,
      ...(extendsNames.length > 0 ? { extends: extendsNames } : {}),
      ...(implementsNames.length > 0 ? { implements: implementsNames } : {}),
    },
  };
  nodes.push(extracted);

  // contains edge
  edges.push({
    sourceQualifiedName: moduleQname(filePath),
    sourceType: 'module',
    targetQualifiedName: qname(filePath, name),
    targetType: 'class',
    edgeType: 'contains',
  });

  // extends edges
  for (const base of extendsNames) {
    edges.push({
      sourceQualifiedName: qname(filePath, name),
      sourceType: 'class',
      targetQualifiedName: base,
      targetType: 'class',
      edgeType: 'extends',
      confidence: 0.8,
    });
  }

  // implements edges
  for (const iface of implementsNames) {
    edges.push({
      sourceQualifiedName: qname(filePath, name),
      sourceType: 'class',
      targetQualifiedName: iface,
      targetType: 'interface',
      edgeType: 'implements',
      confidence: 0.8,
    });
  }
}

function processInterfaceDeclaration(
  node: SyntaxNode,
  filePath: string,
  nodes: ExtractedNode[],
  edges: ExtractedEdge[],
): void {
  const nameNode = node.childForFieldName('name') ??
    node.namedChildren.find((c) => c?.type === 'type_identifier');
  if (!nameNode) return;
  const name = nameNode.text;
  const vis = visibility(node);

  const body = node.namedChildren.find((c) => c?.type === 'interface_body');
  const fields = extractFields(body ?? null);

  const extracted: ExtractedNode = {
    type: 'interface',
    name,
    qualifiedName: qname(filePath, name),
    filePath,
    startLine: node.startPosition.row + 1,
    endLine: node.endPosition.row + 1,
    language: 'typescript',
    visibility: vis,
    metadata: { fields },
  };
  nodes.push(extracted);

  edges.push({
    sourceQualifiedName: moduleQname(filePath),
    sourceType: 'module',
    targetQualifiedName: qname(filePath, name),
    targetType: 'interface',
    edgeType: 'contains',
  });
}

function processTypeAliasDeclaration(
  node: SyntaxNode,
  filePath: string,
  nodes: ExtractedNode[],
  edges: ExtractedEdge[],
): void {
  const nameNode = node.childForFieldName('name') ??
    node.namedChildren.find((c) => c?.type === 'type_identifier');
  if (!nameNode) return;
  const name = nameNode.text;
  const vis = visibility(node);

  // If the value is an object_type, extract fields
  const valueNode = node.childForFieldName('value') ??
    node.namedChildren.find(
      (c) => c?.type === 'object_type' || c?.type === 'union_type' || c?.type === 'intersection_type',
    );
  const fields =
    valueNode?.type === 'object_type' ? extractFields(valueNode) : [];

  const extracted: ExtractedNode = {
    type: 'type',
    name,
    qualifiedName: qname(filePath, name),
    filePath,
    startLine: node.startPosition.row + 1,
    endLine: node.endPosition.row + 1,
    language: 'typescript',
    visibility: vis,
    metadata: { fields },
  };
  nodes.push(extracted);

  edges.push({
    sourceQualifiedName: moduleQname(filePath),
    sourceType: 'module',
    targetQualifiedName: qname(filePath, name),
    targetType: 'type',
    edgeType: 'contains',
  });
}

function processEnumDeclaration(
  node: SyntaxNode,
  filePath: string,
  nodes: ExtractedNode[],
  edges: ExtractedEdge[],
): void {
  const nameNode = node.childForFieldName('name') ??
    node.namedChildren.find((c) => c?.type === 'identifier');
  if (!nameNode) return;
  const name = nameNode.text;
  const vis = visibility(node);

  const body = node.namedChildren.find((c) => c?.type === 'enum_body');
  const members = extractEnumMembers(body ?? null);

  const extracted: ExtractedNode = {
    type: 'enum',
    name,
    qualifiedName: qname(filePath, name),
    filePath,
    startLine: node.startPosition.row + 1,
    endLine: node.endPosition.row + 1,
    language: 'typescript',
    visibility: vis,
    metadata: { members },
  };
  nodes.push(extracted);

  edges.push({
    sourceQualifiedName: moduleQname(filePath),
    sourceType: 'module',
    targetQualifiedName: qname(filePath, name),
    targetType: 'enum',
    edgeType: 'contains',
  });
}

function processLexicalDeclaration(
  node: SyntaxNode,
  filePath: string,
  nodes: ExtractedNode[],
  edges: ExtractedEdge[],
): void {
  // Only extract `const` declarations (not let/var)
  const hasConst = node.children.some(
    (c) => c && !c.isNamed && c.type === 'const',
  );
  if (!hasConst) return;

  const vis = visibility(node);

  for (const child of node.namedChildren) {
    if (!child || child.type !== 'variable_declarator') continue;

    const nameNode = child.childForFieldName('name');
    if (!nameNode) continue;
    const name = nameNode.text;

    // Check if the value is an arrow function — if so, treat as function
    const value = child.childForFieldName('value') ??
      child.namedChildren.find(
        (c) => c && c.type !== 'identifier' && c.type !== 'type_annotation',
      );

    if (value?.type === 'arrow_function') {
      // Arrow function assigned to const → extract as function
      const params = extractParams(
        value.namedChildren.find((c) => c?.type === 'formal_parameters') ?? null,
      );
      const returnType = extractReturnType(value);
      const async = isAsync(value);

      nodes.push({
        type: 'function',
        name,
        qualifiedName: qname(filePath, name),
        filePath,
        startLine: node.startPosition.row + 1,
        endLine: node.endPosition.row + 1,
        language: 'typescript',
        visibility: vis,
        metadata: {
          params,
          ...(returnType ? { returnType } : {}),
          async,
          arrow: true,
        },
      });

      edges.push({
        sourceQualifiedName: moduleQname(filePath),
        sourceType: 'module',
        targetQualifiedName: qname(filePath, name),
        targetType: 'function',
        edgeType: 'contains',
      });
    } else {
      // Regular const — extract as constant
      const valueText = value?.text;

      nodes.push({
        type: 'constant',
        name,
        qualifiedName: qname(filePath, name),
        filePath,
        startLine: node.startPosition.row + 1,
        endLine: node.endPosition.row + 1,
        language: 'typescript',
        visibility: vis,
        metadata: {
          ...(valueText ? { value: valueText } : {}),
        },
      });

      edges.push({
        sourceQualifiedName: moduleQname(filePath),
        sourceType: 'module',
        targetQualifiedName: qname(filePath, name),
        targetType: 'constant',
        edgeType: 'contains',
      });
    }
  }
}
