use std::collections::{HashMap, HashSet};

use sha2::{Digest, Sha256};
use tree_sitter::{Node, Tree};

use crate::models::{EdgeKind, GraphEdge, GraphNode, NodeKind};

use super::languages::SupportedLanguage;
use super::node_types;

/// Result of extracting structure from a single file.
#[derive(Debug, Clone)]
pub struct ExtractionResult {
    pub nodes: Vec<GraphNode>,
    pub edges: Vec<GraphEdge>,
    pub file_hash: String,
}

/// Import map: maps local imported names to their source module paths.
/// e.g., { "useDispatch" → "react-redux", "authSlice" → "./slices/authSlice" }
type ImportMap = HashMap<String, String>;

/// Extract structural nodes and edges from a parsed file.
pub fn extract_file(
    file_path: &str,
    tree: &Tree,
    source: &[u8],
    lang: SupportedLanguage,
) -> ExtractionResult {
    let file_hash = compute_hash(source);
    let mut nodes = Vec::new();
    let mut edges = Vec::new();

    let source_str = std::str::from_utf8(source).unwrap_or("");

    // Add a File node
    nodes.push(GraphNode {
        id: 0,
        kind: NodeKind::File,
        name: file_path
            .rsplit('/')
            .next()
            .unwrap_or(file_path)
            .to_string(),
        qualified_name: file_path.to_string(),
        file_path: file_path.to_string(),
        line_start: Some(1),
        line_end: Some(tree.root_node().end_position().row as i64 + 1),
        language: Some(lang.name().to_string()),
        parent_name: None,
        params: None,
        return_type: None,
        is_test: is_test_file(file_path),
        file_hash: Some(file_hash.clone()),
        signature: None,
        extra: None,
    });

    // Phase 1: Pre-scan to collect import map and defined names
    // Ported from code-review-graph's _collect_file_scope
    let import_map = collect_import_map(tree.root_node(), source_str, lang);
    let mut defined_names: HashSet<String> = HashSet::new();

    // Walk the AST and extract structure
    let class_types = node_types::class_types(lang);
    let function_types = node_types::function_types(lang);
    let import_types = node_types::import_types(lang);
    let call_types = node_types::call_types(lang);
    let constant_types = node_types::constant_types(lang);

    walk_node(
        tree.root_node(),
        file_path,
        source_str,
        lang,
        class_types,
        function_types,
        import_types,
        call_types,
        constant_types,
        &mut nodes,
        &mut edges,
        None, // parent class name
    );

    // Collect defined names from extracted nodes
    for node in &nodes {
        if node.kind != NodeKind::File {
            defined_names.insert(node.name.clone());
        }
    }

    // Phase 2: Resolve call targets using import map + defined names
    // Ported from code-review-graph's _resolve_call_targets
    resolve_call_targets(&mut edges, file_path, &import_map, &defined_names);

    // Phase 3: Generate TESTED_BY edges if this is a test file
    if is_test_file(file_path) {
        generate_tested_by_edges(&mut edges, &defined_names);
    }

    ExtractionResult {
        nodes,
        edges,
        file_hash,
    }
}

fn walk_node(
    node: Node,
    file_path: &str,
    source: &str,
    lang: SupportedLanguage,
    class_types: &[&str],
    function_types: &[&str],
    import_types: &[&str],
    call_types: &[&str],
    constant_types: &[&str],
    nodes: &mut Vec<GraphNode>,
    edges: &mut Vec<GraphEdge>,
    parent_class: Option<&str>,
) {
    let kind_str = node.kind();

    // Extract classes/structs/interfaces
    if class_types.contains(&kind_str) {
        if let Some(name) = extract_name(&node, source, lang) {
            let qualified = make_qualified_name(file_path, &name, parent_class);
            let node_kind = classify_class_node(kind_str, lang);

            nodes.push(GraphNode {
                id: 0,
                kind: node_kind,
                name: name.clone(),
                qualified_name: qualified.clone(),
                file_path: file_path.to_string(),
                line_start: Some(node.start_position().row as i64 + 1),
                line_end: Some(node.end_position().row as i64 + 1),
                language: Some(lang.name().to_string()),
                parent_name: parent_class.map(String::from),
                params: None,
                return_type: None,
                is_test: is_test_name(&name),
                file_hash: None,
                signature: None,
                extra: extract_decorators(&node, source),
            });

            // Add Contains edge from file to class
            edges.push(GraphEdge {
                id: 0,
                kind: EdgeKind::Contains,
                source_qualified: file_path.to_string(),
                target_qualified: qualified.clone(),
                file_path: Some(file_path.to_string()),
                line: Some(node.start_position().row as i64 + 1),
                extra: None,
            });

            // Extract inheritance
            if let Some(superclass) = extract_superclass(&node, source, lang) {
                edges.push(GraphEdge {
                    id: 0,
                    kind: EdgeKind::Inherits,
                    source_qualified: qualified.clone(),
                    target_qualified: superclass,
                    file_path: Some(file_path.to_string()),
                    line: Some(node.start_position().row as i64 + 1),
                    extra: None,
                });
            }

            // Recurse into class body with this class as parent
            let mut cursor = node.walk();
            for child in node.children(&mut cursor) {
                walk_node(
                    child,
                    file_path,
                    source,
                    lang,
                    class_types,
                    function_types,
                    import_types,
                    call_types,
                    constant_types,
                    nodes,
                    edges,
                    Some(&name),
                );
            }
            return; // Don't recurse again below
        }
    }

    // Extract functions/methods
    if function_types.contains(&kind_str) {
        if let Some(name) = extract_name(&node, source, lang) {
            let qualified = make_qualified_name(file_path, &name, parent_class);
            let params = extract_params(&node, source);
            let return_type = extract_return_type(&node, source);

            nodes.push(GraphNode {
                id: 0,
                kind: NodeKind::Function,
                name: name.clone(),
                qualified_name: qualified.clone(),
                file_path: file_path.to_string(),
                line_start: Some(node.start_position().row as i64 + 1),
                line_end: Some(node.end_position().row as i64 + 1),
                language: Some(lang.name().to_string()),
                parent_name: parent_class.map(String::from),
                params: params.clone(),
                return_type: return_type.clone(),
                is_test: is_test_name(&name),
                file_hash: None,
                signature: Some(make_signature(&name, &params, &return_type)),
                extra: extract_decorators(&node, source),
            });

            // Add Contains edge
            let parent_qn = if let Some(cls) = parent_class {
                make_qualified_name(file_path, cls, None)
            } else {
                file_path.to_string()
            };
            edges.push(GraphEdge {
                id: 0,
                kind: EdgeKind::Contains,
                source_qualified: parent_qn,
                target_qualified: qualified,
                file_path: Some(file_path.to_string()),
                line: Some(node.start_position().row as i64 + 1),
                extra: None,
            });
        }
    }

    // Extract imports
    if import_types.contains(&kind_str) {
        if let Some(module_path) = extract_import_module(&node, source, lang) {
            edges.push(GraphEdge {
                id: 0,
                kind: EdgeKind::ImportsFrom,
                source_qualified: file_path.to_string(),
                target_qualified: module_path,
                file_path: Some(file_path.to_string()),
                line: Some(node.start_position().row as i64 + 1),
                extra: None,
            });
        }
    }

    // Extract calls
    if call_types.contains(&kind_str) {
        if let Some(callee_name) = extract_call_name(&node, source) {
            let caller_qn = if let Some(cls) = parent_class {
                make_qualified_name(file_path, cls, None)
            } else {
                file_path.to_string()
            };
            edges.push(GraphEdge {
                id: 0,
                kind: EdgeKind::Calls,
                source_qualified: caller_qn,
                target_qualified: callee_name,
                file_path: Some(file_path.to_string()),
                line: Some(node.start_position().row as i64 + 1),
                extra: None,
            });
        }
    }

    // Extract top-level constants/variables (e.g., `export const X = createSlice(...)`)
    if constant_types.contains(&kind_str) && parent_class.is_none() {
        // For export_statement, look inside for the declaration
        // For lexical/variable declarations, extract the variable name
        extract_constants_from_node(&node, file_path, source, lang, nodes, edges);
    }

    // Recurse into children
    let mut cursor = node.walk();
    for child in node.children(&mut cursor) {
        walk_node(
            child,
            file_path,
            source,
            lang,
            class_types,
            function_types,
            import_types,
            call_types,
            constant_types,
            nodes,
            edges,
            parent_class,
        );
    }
}

/// Arrow function value types in JS/TS AST.
const JS_FUNC_VALUE_TYPES: &[&str] = &["arrow_function", "function_expression", "function"];

/// Extract variable declarations. If the value is an arrow function or function expression,
/// create a Function node. Otherwise create a Constant node.
/// This handles the critical `const Component = () => {}` pattern that covers 80%+ of React code.
/// Ported from code-review-graph's `_extract_js_var_functions`.
fn extract_constants_from_node(
    node: &Node,
    file_path: &str,
    source: &str,
    _lang: SupportedLanguage,
    nodes: &mut Vec<GraphNode>,
    edges: &mut Vec<GraphEdge>,
) {
    // For export_statement, look inside for declarations
    let decl_node = if node.kind() == "export_statement" {
        let mut cursor = node.walk();
        let mut found = None;
        for child in node.children(&mut cursor) {
            if child.kind() == "lexical_declaration" || child.kind() == "variable_declaration" {
                found = Some(child);
                break;
            }
        }
        found
    } else {
        Some(*node)
    };

    let decl = match decl_node {
        Some(d) => d,
        None => return,
    };

    let mut cursor = decl.walk();
    for child in decl.children(&mut cursor) {
        if child.kind() != "variable_declarator" {
            continue;
        }

        let name_node = match child.child_by_field_name("name") {
            Some(n) => n,
            None => continue,
        };

        // Handle destructured exports: const { A, B, C } = someObject
        // These are common with RTK Query: const { useXQuery, useYMutation } = api
        if name_node.kind() == "object_pattern" {
            extract_destructured_names(&name_node, &child, file_path, source, nodes, edges);
            continue;
        }

        // Handle array destructuring: const [a, b] = something
        if name_node.kind() == "array_pattern" {
            continue; // Skip array destructuring for now
        }

        let name = match name_node.utf8_text(source.as_bytes()) {
            Ok(n) => n.to_string(),
            Err(_) => continue,
        };

        if name.len() <= 1 || name == "module" || name == "exports" {
            continue;
        }

        let qualified = make_qualified_name(file_path, &name, None);

        // Skip if already extracted
        if nodes.iter().any(|n| n.qualified_name == qualified) {
            continue;
        }

        // Check if the value is an arrow function or function expression
        let value_node = child.child_by_field_name("value");
        let is_function = value_node.map_or(false, |v| {
            JS_FUNC_VALUE_TYPES.contains(&v.kind())
                // Also handle: const foo = React.memo(() => {}) and createAsyncThunk(...)
                || v.kind() == "call_expression"
                    && v.child(0).map_or(false, |callee| {
                        let callee_text = callee.utf8_text(source.as_bytes()).unwrap_or("");
                        callee_text.starts_with("React.memo")
                            || callee_text.starts_with("React.forwardRef")
                            || callee_text.starts_with("React.lazy")
                            || callee_text == "memo"
                            || callee_text == "forwardRef"
                            || callee_text == "lazy"
                            || callee_text == "createAsyncThunk"
                            || callee_text == "createSlice"
                            || callee_text == "createApi"
                            || callee_text == "createContext"
                            || callee_text == "createSelector"
                    })
        });

        let (node_kind, params, return_type, signature) = if is_function {
            let func_node = value_node.unwrap();
            let params = extract_params(&func_node, source);
            let return_type = extract_return_type(&func_node, source);
            let sig = make_signature(&name, &params, &return_type);
            (NodeKind::Function, params, return_type, Some(sig))
        } else {
            (NodeKind::Constant, None, None, None)
        };

        nodes.push(GraphNode {
            id: 0,
            kind: node_kind,
            name: name.clone(),
            qualified_name: qualified.clone(),
            file_path: file_path.to_string(),
            line_start: Some(child.start_position().row as i64 + 1),
            line_end: Some(child.end_position().row as i64 + 1),
            language: None,
            parent_name: None,
            params,
            return_type,
            is_test: is_test_name(&name),
            file_hash: None,
            signature,
            extra: None,
        });

        edges.push(GraphEdge {
            id: 0,
            kind: EdgeKind::Contains,
            source_qualified: file_path.to_string(),
            target_qualified: qualified,
            file_path: Some(file_path.to_string()),
            line: Some(child.start_position().row as i64 + 1),
            extra: None,
        });
    }
}

/// Extract names from destructured assignment: const { A, B } = X
/// Creates Constant nodes for each destructured name.
/// Critical for RTK Query: const { useXQuery, useYMutation } = createApi(...)
fn extract_destructured_names(
    pattern: &Node,
    declarator: &Node,
    file_path: &str,
    source: &str,
    nodes: &mut Vec<GraphNode>,
    edges: &mut Vec<GraphEdge>,
) {
    let mut cursor = pattern.walk();
    for child in pattern.children(&mut cursor) {
        // shorthand_property_identifier_pattern: { A } or property identifier
        let name = match child.kind() {
            "shorthand_property_identifier_pattern" | "shorthand_property_identifier" => child
                .utf8_text(source.as_bytes())
                .ok()
                .map(|s| s.to_string()),
            "pair_pattern" => {
                // { A: B } — extract B (the local name)
                child
                    .child_by_field_name("value")
                    .and_then(|v| v.utf8_text(source.as_bytes()).ok())
                    .map(|s| s.to_string())
            }
            _ => None,
        };

        if let Some(name) = name {
            if name.len() <= 1 {
                continue;
            }
            let qualified = make_qualified_name(file_path, &name, None);
            if nodes.iter().any(|n| n.qualified_name == qualified) {
                continue;
            }

            // Destructured exports are typically Functions (hooks) or Constants
            let kind = if name.starts_with("use")
                && name.len() > 3
                && name.chars().nth(3).map_or(false, |c| c.is_uppercase())
            {
                NodeKind::Function // React hooks / RTK Query hooks
            } else {
                NodeKind::Constant
            };

            nodes.push(GraphNode {
                id: 0,
                kind,
                name: name.clone(),
                qualified_name: qualified.clone(),
                file_path: file_path.to_string(),
                line_start: Some(declarator.start_position().row as i64 + 1),
                line_end: Some(declarator.end_position().row as i64 + 1),
                language: None,
                parent_name: None,
                params: None,
                return_type: None,
                is_test: false,
                file_hash: None,
                signature: None,
                extra: None,
            });

            edges.push(GraphEdge {
                id: 0,
                kind: EdgeKind::Contains,
                source_qualified: file_path.to_string(),
                target_qualified: qualified,
                file_path: Some(file_path.to_string()),
                line: Some(declarator.start_position().row as i64 + 1),
                extra: None,
            });
        }
    }
}

// --- Pre-scan and post-resolve (ported from code-review-graph) ---

/// Pre-scan top-level AST to collect import map: {local_name → module_path}.
/// Ported from code-review-graph's `_collect_file_scope`.
fn collect_import_map(root: Node, source: &str, lang: SupportedLanguage) -> ImportMap {
    let mut import_map = ImportMap::new();

    let mut cursor = root.walk();
    for child in root.children(&mut cursor) {
        let kind = child.kind();

        // Handle export statements wrapping imports, and direct import statements
        let is_import = kind == "import_statement" || kind == "import_from_statement";
        let is_export_with_import = kind == "export_statement" && {
            let mut found = false;
            let mut ec = child.walk();
            for sub in child.children(&mut ec) {
                if sub.kind() == "import_statement" {
                    found = true;
                    break;
                }
            }
            found
        };

        if !is_import && !is_export_with_import {
            continue;
        }

        // For exports wrapping imports, find the import child
        let target = if kind == "export_statement" {
            let mut ec2 = child.walk();
            let mut import_child = None;
            for sub in child.children(&mut ec2) {
                if sub.kind() == "import_statement" {
                    import_child = Some(sub);
                    break;
                }
            }
            match import_child {
                Some(ic) => ic,
                None => continue,
            }
        } else {
            child
        };

        // Extract module path
        let module = extract_import_module(&target, source, lang);
        let module_path = match module {
            Some(m) => m,
            None => continue,
        };

        // Extract imported names
        match lang {
            SupportedLanguage::Python => {
                // from X import A, B / from X import A as B
                collect_python_import_names(&target, source, &module_path, &mut import_map);
            }
            SupportedLanguage::JavaScript
            | SupportedLanguage::TypeScript
            | SupportedLanguage::Tsx => {
                collect_js_import_names(&target, source, &module_path, &mut import_map);
            }
            _ => {
                // For other languages, try generic name extraction
                if let Some(name) = extract_name(&target, source, lang) {
                    import_map.insert(name, module_path);
                }
            }
        }
    }

    import_map
}

/// Collect Python import names: from X import A, B as C → {A: X, C: X}
fn collect_python_import_names(node: &Node, source: &str, module: &str, map: &mut ImportMap) {
    let mut cursor = node.walk();
    for child in node.children(&mut cursor) {
        if child.kind() == "dotted_name" || child.kind() == "aliased_import" {
            // aliased: from X import A as B → name is B
            if child.kind() == "aliased_import" {
                if let Some(alias) = child.child_by_field_name("alias") {
                    if let Ok(name) = alias.utf8_text(source.as_bytes()) {
                        map.insert(name.to_string(), module.to_string());
                    }
                }
            } else if let Ok(name) = child.utf8_text(source.as_bytes()) {
                map.insert(name.to_string(), module.to_string());
            }
        }
        // Plain identifier in import list
        if child.kind() == "identifier" {
            if let Ok(name) = child.utf8_text(source.as_bytes()) {
                map.insert(name.to_string(), module.to_string());
            }
        }
    }
}

/// Collect JS/TS import names: import { A, B as C } from './x' → {A: './x', C: './x'}
/// Also handles: import Foo from './x' → {Foo: './x'} (default import)
fn collect_js_import_names(node: &Node, source: &str, module: &str, map: &mut ImportMap) {
    let mut cursor = node.walk();
    for child in node.children(&mut cursor) {
        match child.kind() {
            "import_clause" => {
                // Walk inside import_clause for named and default imports
                let mut inner = child.walk();
                for sub in child.children(&mut inner) {
                    match sub.kind() {
                        "identifier" => {
                            // Default import: import Foo from './x'
                            if let Ok(name) = sub.utf8_text(source.as_bytes()) {
                                map.insert(name.to_string(), module.to_string());
                            }
                        }
                        "named_imports" => {
                            collect_js_named_imports(&sub, source, module, map);
                        }
                        "namespace_import" => {
                            // import * as Foo from './x'
                            if let Some(name_node) = sub.child_by_field_name("name") {
                                if let Ok(name) = name_node.utf8_text(source.as_bytes()) {
                                    map.insert(name.to_string(), module.to_string());
                                }
                            }
                        }
                        _ => {}
                    }
                }
            }
            "named_imports" => {
                collect_js_named_imports(&child, source, module, map);
            }
            _ => {}
        }
    }
}

/// Collect names from { A, B as C } in JS/TS imports.
fn collect_js_named_imports(node: &Node, source: &str, module: &str, map: &mut ImportMap) {
    let mut cursor = node.walk();
    for child in node.children(&mut cursor) {
        if child.kind() == "import_specifier" {
            // Check for alias: import { A as B } → local name is B
            let local_name = child
                .child_by_field_name("alias")
                .or_else(|| child.child_by_field_name("name"))
                .and_then(|n| n.utf8_text(source.as_bytes()).ok())
                .map(|s| s.to_string());

            if let Some(name) = local_name {
                map.insert(name, module.to_string());
            }
        }
    }
}

/// Post-extraction: resolve bare call targets using import map and defined names.
/// Ported from code-review-graph's `_resolve_call_targets`.
fn resolve_call_targets(
    edges: &mut Vec<GraphEdge>,
    file_path: &str,
    import_map: &ImportMap,
    defined_names: &HashSet<String>,
) {
    // Build symbol table: name → qualified_name for locally defined symbols
    // (These are already qualified from the extraction phase)

    for edge in edges.iter_mut() {
        if edge.kind != EdgeKind::Calls {
            continue;
        }

        // Skip already-qualified targets (contain "::")
        if edge.target_qualified.contains("::") {
            continue;
        }

        let bare_name = edge
            .target_qualified
            .split('.')
            .next()
            .unwrap_or(&edge.target_qualified)
            .to_string();

        // Priority 1: If the name is defined in this file, qualify it
        if defined_names.contains(&bare_name) {
            edge.target_qualified = format!("{}::{}", file_path, bare_name);
            continue;
        }

        // Priority 2: If the name was imported, point to the source module
        if let Some(module_path) = import_map.get(&bare_name) {
            // The target becomes module_path::bare_name
            // (The filesystem resolver will resolve module_path to a real file later)
            edge.target_qualified = format!("{}::{}", module_path, bare_name);
            continue;
        }

        // Priority 3: Leave as bare name (will be resolved by post-build step)
    }
}

/// Generate TESTED_BY edges: when test code calls production functions,
/// create a reverse edge. Ported from code-review-graph.
fn generate_tested_by_edges(edges: &mut Vec<GraphEdge>, _defined_names: &HashSet<String>) {
    let mut new_edges = Vec::new();

    for edge in edges.iter() {
        if edge.kind != EdgeKind::Calls {
            continue;
        }

        // Skip calls to test framework functions (describe, it, expect, etc.)
        let target_bare = edge
            .target_qualified
            .rsplit("::")
            .next()
            .unwrap_or(&edge.target_qualified);
        if matches!(
            target_bare,
            "describe"
                | "it"
                | "test"
                | "expect"
                | "beforeEach"
                | "afterEach"
                | "beforeAll"
                | "afterAll"
                | "vi"
                | "jest"
                | "mock"
                | "fn"
                | "toBe"
                | "toEqual"
                | "toHaveBeenCalled"
                | "toThrow"
        ) {
            continue;
        }

        // Skip calls without a qualified target (can't create a meaningful edge)
        if !edge.target_qualified.contains("::") && !edge.target_qualified.contains('/') {
            continue;
        }

        // The source is from a test file — check by source_qualified
        let source_is_test = if edge.source_qualified.contains("::") {
            let name = edge.source_qualified.rsplit("::").next().unwrap_or("");
            is_test_name(name)
        } else {
            // Source is a file path — check if it's a test file
            is_test_file(&edge.source_qualified)
        };

        if source_is_test {
            new_edges.push(GraphEdge {
                id: 0,
                kind: EdgeKind::TestedBy,
                source_qualified: edge.target_qualified.clone(), // production function
                target_qualified: edge.source_qualified.clone(), // test file/function
                file_path: edge.file_path.clone(),
                line: edge.line,
                extra: None,
            });
        }
    }

    edges.extend(new_edges);
}

// --- Helpers ---

fn compute_hash(source: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(source);
    format!("{:x}", hasher.finalize())
}

fn make_qualified_name(file_path: &str, name: &str, parent: Option<&str>) -> String {
    match parent {
        Some(p) => format!("{}::{}.{}", file_path, p, name),
        None => format!("{}::{}", file_path, name),
    }
}

fn make_signature(name: &str, params: &Option<String>, return_type: &Option<String>) -> String {
    let params_str = params.as_deref().unwrap_or("");
    match return_type {
        Some(rt) => format!("{}({}) -> {}", name, params_str, rt),
        None => format!("{}({})", name, params_str),
    }
}

/// Extract the name identifier from a node.
fn extract_name(node: &Node, source: &str, _lang: SupportedLanguage) -> Option<String> {
    // Most languages use a child named "name" with kind "identifier" or "type_identifier"
    let mut cursor = node.walk();
    for child in node.children(&mut cursor) {
        match child.kind() {
            "identifier" | "type_identifier" | "property_identifier" | "constant" => {
                if let Some(prev) = child.prev_sibling() {
                    // Skip if this identifier isn't the name position
                    // (some nodes have identifiers in other positions)
                    if prev.kind() == "." || prev.kind() == "::" {
                        continue;
                    }
                }
                return Some(child.utf8_text(source.as_bytes()).ok()?.to_string());
            }
            "name" => {
                return Some(child.utf8_text(source.as_bytes()).ok()?.to_string());
            }
            _ => {}
        }
    }

    // Fallback: check for named child "name"
    if let Some(name_node) = node.child_by_field_name("name") {
        return Some(name_node.utf8_text(source.as_bytes()).ok()?.to_string());
    }

    None
}

/// Extract function parameters as a comma-separated string.
fn extract_params(node: &Node, source: &str) -> Option<String> {
    if let Some(params_node) = node.child_by_field_name("parameters") {
        let text = params_node.utf8_text(source.as_bytes()).ok()?;
        // Strip outer parens
        let trimmed = text.trim_start_matches('(').trim_end_matches(')').trim();
        if trimmed.is_empty() {
            return None;
        }
        return Some(trimmed.to_string());
    }
    None
}

/// Extract the return type annotation if present.
fn extract_return_type(node: &Node, source: &str) -> Option<String> {
    if let Some(rt_node) = node.child_by_field_name("return_type") {
        return Some(
            rt_node
                .utf8_text(source.as_bytes())
                .ok()?
                .trim()
                .to_string(),
        );
    }
    // Some languages use "type" field for return type
    if let Some(type_node) = node.child_by_field_name("type") {
        return Some(
            type_node
                .utf8_text(source.as_bytes())
                .ok()?
                .trim()
                .to_string(),
        );
    }
    None
}

/// Extract decorators/annotations preceding a node.
fn extract_decorators(node: &Node, source: &str) -> Option<String> {
    let mut decorators = Vec::new();
    let mut sibling = node.prev_sibling();
    while let Some(sib) = sibling {
        if sib.kind() == "decorator"
            || sib.kind() == "annotation"
            || sib.kind() == "marker_annotation"
        {
            if let Ok(text) = sib.utf8_text(source.as_bytes()) {
                decorators.push(text.trim().to_string());
            }
        } else {
            break;
        }
        sibling = sib.prev_sibling();
    }

    if decorators.is_empty() {
        None
    } else {
        decorators.reverse();
        Some(serde_json::to_string(&decorators).unwrap_or_default())
    }
}

/// Extract the superclass/parent from a class definition.
fn extract_superclass(node: &Node, source: &str, _lang: SupportedLanguage) -> Option<String> {
    // Look for "superclass" or "superclasses" field
    if let Some(super_node) = node.child_by_field_name("superclass") {
        return Some(
            super_node
                .utf8_text(source.as_bytes())
                .ok()?
                .trim()
                .to_string(),
        );
    }
    if let Some(super_node) = node.child_by_field_name("superclasses") {
        return Some(
            super_node
                .utf8_text(source.as_bytes())
                .ok()?
                .trim()
                .to_string(),
        );
    }
    // TypeScript/Java: look for "extends" clause
    let mut cursor = node.walk();
    for child in node.children(&mut cursor) {
        if child.kind() == "class_heritage"
            || child.kind() == "superclass"
            || child.kind() == "extends_clause"
        {
            return Some(child.utf8_text(source.as_bytes()).ok()?.trim().to_string());
        }
    }
    None
}

/// Extract the module/path from an import statement.
fn extract_import_module(node: &Node, source: &str, _lang: SupportedLanguage) -> Option<String> {
    // Try "source" field (JS/TS: import ... from 'module')
    if let Some(src) = node.child_by_field_name("source") {
        let text = src.utf8_text(source.as_bytes()).ok()?;
        return Some(text.trim_matches(|c| c == '\'' || c == '"').to_string());
    }
    // Try "module_name" field (Python: from module import ...)
    if let Some(mod_name) = node.child_by_field_name("module_name") {
        return Some(mod_name.utf8_text(source.as_bytes()).ok()?.to_string());
    }
    // Try "path" field (Go, Rust)
    if let Some(path_node) = node.child_by_field_name("path") {
        let text = path_node.utf8_text(source.as_bytes()).ok()?;
        return Some(text.trim_matches('"').to_string());
    }
    // Fallback: look for string_literal children
    let mut cursor = node.walk();
    for child in node.children(&mut cursor) {
        if child.kind() == "string"
            || child.kind() == "string_literal"
            || child.kind() == "interpreted_string_literal"
        {
            let text = child.utf8_text(source.as_bytes()).ok()?;
            return Some(text.trim_matches(|c| c == '\'' || c == '"').to_string());
        }
    }
    None
}

/// Extract the callee name from a call expression.
fn extract_call_name(node: &Node, source: &str) -> Option<String> {
    if let Some(func_node) = node.child_by_field_name("function") {
        return Some(func_node.utf8_text(source.as_bytes()).ok()?.to_string());
    }
    // Some grammars use "name" or first child
    if let Some(name_node) = node.child_by_field_name("name") {
        return Some(name_node.utf8_text(source.as_bytes()).ok()?.to_string());
    }
    // Fallback: first child if it's an identifier
    if let Some(first) = node.child(0) {
        if first.kind() == "identifier"
            || first.kind() == "member_expression"
            || first.kind() == "scoped_identifier"
        {
            return Some(first.utf8_text(source.as_bytes()).ok()?.to_string());
        }
    }
    None
}

/// Classify what kind of graph node a "class-like" AST node should be.
fn classify_class_node(kind_str: &str, _lang: SupportedLanguage) -> NodeKind {
    match kind_str {
        "interface_declaration" | "trait_item" | "trait_definition" | "protocol_declaration" => {
            NodeKind::Type
        }
        "enum_item" | "enum_declaration" | "enum_specifier" => NodeKind::Enum,
        "type_alias_declaration" => NodeKind::Type,
        _ => NodeKind::Class,
    }
}

/// Check if a file path looks like a test file.
fn is_test_file(path: &str) -> bool {
    let lower = path.to_lowercase();
    lower.contains("test") || lower.contains("spec") || lower.contains("__tests__")
}

/// Check if a symbol name looks like a test.
fn is_test_name(name: &str) -> bool {
    let lower = name.to_lowercase();
    lower.starts_with("test_")
        || lower.starts_with("test")
        || lower.ends_with("_test")
        || lower.ends_with("_spec")
        || lower.ends_with("test")
        || lower.starts_with("it_")
        || lower.starts_with("should_")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::parser::languages::parse_source;

    #[cfg(feature = "lang-python")]
    #[test]
    fn extract_python_functions_and_class() {
        let source = br#"
class User:
    def __init__(self, name):
        self.name = name

    def greet(self):
        return f"Hello, {self.name}"

def create_user(name):
    return User(name)
"#;
        let tree = parse_source(SupportedLanguage::Python, source).unwrap();
        let result = extract_file("src/user.py", &tree, source, SupportedLanguage::Python);

        // Should have: File, User class, __init__, greet, create_user
        let names: Vec<&str> = result.nodes.iter().map(|n| n.name.as_str()).collect();
        assert!(
            names.contains(&"User"),
            "Missing User class. Found: {:?}",
            names
        );
        assert!(
            names.contains(&"create_user"),
            "Missing create_user. Found: {:?}",
            names
        );

        // Should have Contains edges
        let contains_edges: Vec<_> = result
            .edges
            .iter()
            .filter(|e| e.kind == EdgeKind::Contains)
            .collect();
        assert!(!contains_edges.is_empty(), "Expected Contains edges");
    }

    #[cfg(feature = "lang-python")]
    #[test]
    fn extract_python_imports() {
        let source = br#"
from auth import verify_token
import os
"#;
        let tree = parse_source(SupportedLanguage::Python, source).unwrap();
        let result = extract_file("src/main.py", &tree, source, SupportedLanguage::Python);

        let import_edges: Vec<_> = result
            .edges
            .iter()
            .filter(|e| e.kind == EdgeKind::ImportsFrom)
            .collect();
        assert!(
            !import_edges.is_empty(),
            "Expected import edges. All edges: {:?}",
            result
                .edges
                .iter()
                .map(|e| (&e.kind, &e.target_qualified))
                .collect::<Vec<_>>()
        );
    }

    #[cfg(feature = "lang-typescript")]
    #[test]
    fn extract_typescript_interface_and_enum() {
        let source = br#"
interface User {
    name: string;
    role: UserRole;
}

enum UserRole {
    Admin = "admin",
    Member = "member",
}

function createUser(name: string): User {
    return { name, role: UserRole.Member };
}
"#;
        let tree = parse_source(SupportedLanguage::TypeScript, source).unwrap();
        let result = extract_file("src/user.ts", &tree, source, SupportedLanguage::TypeScript);

        let names: Vec<&str> = result.nodes.iter().map(|n| n.name.as_str()).collect();
        assert!(
            names.contains(&"User"),
            "Missing User interface. Found: {:?}",
            names
        );
        assert!(
            names.contains(&"createUser"),
            "Missing createUser function. Found: {:?}",
            names
        );
    }

    #[cfg(feature = "lang-python")]
    #[test]
    fn extract_inheritance() {
        let source = br#"
class Animal:
    pass

class Dog(Animal):
    pass
"#;
        let tree = parse_source(SupportedLanguage::Python, source).unwrap();
        let result = extract_file("src/animals.py", &tree, source, SupportedLanguage::Python);

        let inherits_edges: Vec<_> = result
            .edges
            .iter()
            .filter(|e| e.kind == EdgeKind::Inherits)
            .collect();
        assert!(
            !inherits_edges.is_empty(),
            "Expected Inherits edge for Dog -> Animal"
        );
    }

    #[test]
    fn test_detection_by_filename() {
        assert!(is_test_file("tests/test_auth.py"));
        assert!(is_test_file("src/__tests__/user.test.ts"));
        assert!(is_test_file("spec/models/user_spec.rb"));
        assert!(!is_test_file("src/auth.ts"));
    }

    #[test]
    fn test_detection_by_name() {
        assert!(is_test_name("test_verify_token"));
        assert!(is_test_name("TestUserCreation"));
        assert!(is_test_name("should_return_true"));
        assert!(!is_test_name("verify_token"));
        assert!(!is_test_name("create_user"));
    }

    #[test]
    fn qualified_name_generation() {
        assert_eq!(
            make_qualified_name("src/auth.ts", "verify", None),
            "src/auth.ts::verify"
        );
        assert_eq!(
            make_qualified_name("src/auth.ts", "verify", Some("AuthService")),
            "src/auth.ts::AuthService.verify"
        );
    }

    #[test]
    fn signature_generation() {
        assert_eq!(
            make_signature(
                "verify",
                &Some("token: string".to_string()),
                &Some("boolean".to_string())
            ),
            "verify(token: string) -> boolean"
        );
        assert_eq!(make_signature("greet", &None, &None), "greet()");
    }

    #[test]
    fn file_hash_is_deterministic() {
        let hash1 = compute_hash(b"hello world");
        let hash2 = compute_hash(b"hello world");
        assert_eq!(hash1, hash2);

        let hash3 = compute_hash(b"different content");
        assert_ne!(hash1, hash3);
    }
}
