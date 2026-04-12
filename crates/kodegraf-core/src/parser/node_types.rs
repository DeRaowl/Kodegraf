use super::languages::SupportedLanguage;

/// Per-language AST node type names for structural extraction.
/// Comprehensive mappings ported from code-review-graph's parser.py,
/// augmented with additional types for better coverage.

/// Node types that represent class/struct/interface definitions.
pub fn class_types(lang: SupportedLanguage) -> &'static [&'static str] {
    match lang {
        SupportedLanguage::Python => &["class_definition"],
        SupportedLanguage::JavaScript | SupportedLanguage::Tsx => &["class_declaration", "class"],
        SupportedLanguage::TypeScript => &[
            "class_declaration",
            "class",
            "interface_declaration",
            "type_alias_declaration",
        ],
        SupportedLanguage::Go => &["type_declaration"],
        SupportedLanguage::Rust => &["struct_item", "enum_item", "trait_item", "impl_item"],
        SupportedLanguage::Java => &[
            "class_declaration",
            "interface_declaration",
            "enum_declaration",
            "annotation_type_declaration",
        ],
        SupportedLanguage::Ruby => &["class", "module"],
        SupportedLanguage::C => &[
            "struct_specifier",
            "enum_specifier",
            "union_specifier",
            "type_definition",
        ],
        SupportedLanguage::Cpp => &[
            "class_specifier",
            "struct_specifier",
            "enum_specifier",
            "union_specifier",
        ],
        SupportedLanguage::CSharp => &[
            "class_declaration",
            "interface_declaration",
            "enum_declaration",
            "struct_declaration",
            "record_declaration",
        ],
        SupportedLanguage::Php => &[
            "class_declaration",
            "interface_declaration",
            "trait_declaration",
            "enum_declaration",
        ],
        SupportedLanguage::Kotlin => &[
            "class_declaration",
            "object_declaration",
            "interface_declaration",
        ],
        SupportedLanguage::Swift => &[
            "class_declaration",
            "struct_declaration",
            "protocol_declaration",
            "enum_declaration",
        ],
        SupportedLanguage::Scala => &[
            "class_definition",
            "object_definition",
            "trait_definition",
            "enum_definition",
        ],
        SupportedLanguage::Lua => &[],
        SupportedLanguage::R => &[],
        SupportedLanguage::Dart => &["class_definition", "enum_declaration", "mixin_declaration"],
        SupportedLanguage::Perl => &["package_statement", "class_statement", "role_statement"],
        SupportedLanguage::Solidity => &[
            "contract_declaration",
            "interface_declaration",
            "library_declaration",
            "struct_declaration",
            "enum_declaration",
            "error_declaration",
            "user_defined_type_definition",
        ],
    }
}

/// Node types that represent function/method definitions.
pub fn function_types(lang: SupportedLanguage) -> &'static [&'static str] {
    match lang {
        SupportedLanguage::Python => &["function_definition"],
        SupportedLanguage::JavaScript | SupportedLanguage::Tsx => &[
            "function_declaration",
            "method_definition",
            "arrow_function",
            "function",
        ],
        SupportedLanguage::TypeScript => &[
            "function_declaration",
            "method_definition",
            "arrow_function",
            "function_signature",
            "method_signature",
        ],
        SupportedLanguage::Go => &["function_declaration", "method_declaration"],
        SupportedLanguage::Rust => &["function_item", "function_signature_item"],
        SupportedLanguage::Java => &["method_declaration", "constructor_declaration"],
        SupportedLanguage::Ruby => &["method", "singleton_method"],
        SupportedLanguage::C => &["function_definition"],
        SupportedLanguage::Cpp => &["function_definition"],
        SupportedLanguage::CSharp => &[
            "method_declaration",
            "constructor_declaration",
            "local_function_statement",
        ],
        SupportedLanguage::Php => &["function_definition", "method_declaration"],
        SupportedLanguage::Kotlin => &["function_declaration"],
        SupportedLanguage::Swift => &["function_declaration", "init_declaration"],
        SupportedLanguage::Scala => &["function_definition", "val_definition"],
        SupportedLanguage::Lua => &[
            "function_declaration",
            "local_function_declaration_statement",
        ],
        SupportedLanguage::R => &["function_definition"],
        SupportedLanguage::Dart => &["function_signature", "method_signature"],
        SupportedLanguage::Perl => &[
            "subroutine_declaration_statement",
            "method_declaration_statement",
        ],
        SupportedLanguage::Solidity => &[
            "function_definition",
            "constructor_definition",
            "modifier_definition",
            "event_definition",
            "fallback_receive_definition",
        ],
    }
}

/// Node types that represent import/require/use statements.
pub fn import_types(lang: SupportedLanguage) -> &'static [&'static str] {
    match lang {
        SupportedLanguage::Python => &["import_statement", "import_from_statement"],
        SupportedLanguage::JavaScript | SupportedLanguage::TypeScript | SupportedLanguage::Tsx => {
            &["import_statement"]
        }
        SupportedLanguage::Go => &["import_declaration"],
        SupportedLanguage::Rust => &["use_declaration"],
        SupportedLanguage::Java => &["import_declaration"],
        SupportedLanguage::Ruby => &["call"],
        SupportedLanguage::C | SupportedLanguage::Cpp => &["preproc_include"],
        SupportedLanguage::CSharp => &["using_directive"],
        SupportedLanguage::Php => &["namespace_use_declaration"],
        SupportedLanguage::Kotlin => &["import_header"],
        SupportedLanguage::Swift => &["import_declaration"],
        SupportedLanguage::Scala => &["import_declaration"],
        SupportedLanguage::Lua => &["function_call"],
        SupportedLanguage::R => &["call"],
        SupportedLanguage::Dart => &["import_or_export"],
        SupportedLanguage::Perl => &["use_statement", "require_expression"],
        SupportedLanguage::Solidity => &["import_directive"],
    }
}

/// Node types that represent function/method calls.
pub fn call_types(lang: SupportedLanguage) -> &'static [&'static str] {
    match lang {
        SupportedLanguage::Python => &["call"],
        SupportedLanguage::JavaScript | SupportedLanguage::TypeScript | SupportedLanguage::Tsx => {
            &["call_expression", "new_expression"]
        }
        SupportedLanguage::Go => &["call_expression"],
        SupportedLanguage::Rust => &["call_expression", "macro_invocation"],
        SupportedLanguage::Java => &["method_invocation", "object_creation_expression"],
        SupportedLanguage::Ruby => &["call", "method_call"],
        SupportedLanguage::C | SupportedLanguage::Cpp => &["call_expression"],
        SupportedLanguage::CSharp => &["invocation_expression", "object_creation_expression"],
        SupportedLanguage::Php => &["function_call_expression", "member_call_expression"],
        SupportedLanguage::Kotlin => &["call_expression"],
        SupportedLanguage::Swift => &["call_expression"],
        SupportedLanguage::Scala => &["call_expression", "instance_expression", "generic_function"],
        SupportedLanguage::Lua => &["function_call"],
        SupportedLanguage::R => &["call"],
        SupportedLanguage::Dart => &["function_expression_invocation"],
        SupportedLanguage::Perl => &[
            "call_expression",
            "function_call_expression",
            "method_call_expression",
        ],
        SupportedLanguage::Solidity => &["call_expression"],
    }
}

/// Node types that represent exported constants/variables.
pub fn constant_types(lang: SupportedLanguage) -> &'static [&'static str] {
    match lang {
        SupportedLanguage::JavaScript | SupportedLanguage::TypeScript | SupportedLanguage::Tsx => {
            &[
                "lexical_declaration",
                "variable_declaration",
                "export_statement",
            ]
        }
        SupportedLanguage::Python => &["assignment", "expression_statement"],
        SupportedLanguage::Rust => &["const_item", "static_item"],
        SupportedLanguage::Go => &["const_declaration", "var_declaration"],
        SupportedLanguage::Java => &["field_declaration"],
        SupportedLanguage::Ruby => &["assignment"],
        SupportedLanguage::CSharp => &["field_declaration"],
        SupportedLanguage::Solidity => &["state_variable_declaration"],
        _ => &[],
    }
}
