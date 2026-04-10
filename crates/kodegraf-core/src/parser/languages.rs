use tree_sitter::Language;

/// Supported languages with their display names.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum SupportedLanguage {
    Python,
    JavaScript,
    TypeScript,
    Tsx,
    Go,
    Rust,
    Java,
    Ruby,
    C,
    Cpp,
    CSharp,
    Php,
    Kotlin,
    Swift,
    Scala,
    Lua,
    R,
    Dart,
    Perl,
    Solidity,
}

impl SupportedLanguage {
    pub fn name(&self) -> &'static str {
        match self {
            Self::Python => "python",
            Self::JavaScript => "javascript",
            Self::TypeScript => "typescript",
            Self::Tsx => "tsx",
            Self::Go => "go",
            Self::Rust => "rust",
            Self::Java => "java",
            Self::Ruby => "ruby",
            Self::C => "c",
            Self::Cpp => "cpp",
            Self::CSharp => "csharp",
            Self::Php => "php",
            Self::Kotlin => "kotlin",
            Self::Swift => "swift",
            Self::Scala => "scala",
            Self::Lua => "lua",
            Self::R => "r",
            Self::Dart => "dart",
            Self::Perl => "perl",
            Self::Solidity => "solidity",
        }
    }
}

/// Map a file extension (without dot) to a SupportedLanguage.
pub fn language_for_extension(ext: &str) -> Option<SupportedLanguage> {
    match ext.to_lowercase().as_str() {
        "py" | "pyi" => Some(SupportedLanguage::Python),
        "js" | "mjs" | "cjs" | "jsx" => Some(SupportedLanguage::JavaScript),
        "ts" => Some(SupportedLanguage::TypeScript),
        "tsx" => Some(SupportedLanguage::Tsx),
        "go" => Some(SupportedLanguage::Go),
        "rs" => Some(SupportedLanguage::Rust),
        "java" => Some(SupportedLanguage::Java),
        "rb" => Some(SupportedLanguage::Ruby),
        "c" | "h" => Some(SupportedLanguage::C),
        "cpp" | "cc" | "cxx" | "hpp" | "hh" => Some(SupportedLanguage::Cpp),
        "cs" => Some(SupportedLanguage::CSharp),
        "php" => Some(SupportedLanguage::Php),
        "kt" | "kts" => Some(SupportedLanguage::Kotlin),
        "swift" => Some(SupportedLanguage::Swift),
        "scala" | "sc" => Some(SupportedLanguage::Scala),
        "lua" => Some(SupportedLanguage::Lua),
        "r" => Some(SupportedLanguage::R),
        "dart" => Some(SupportedLanguage::Dart),
        "pl" | "pm" => Some(SupportedLanguage::Perl),
        "sol" => Some(SupportedLanguage::Solidity),
        _ => None,
    }
}

/// Get the tree-sitter Language for a SupportedLanguage.
/// Returns None if the grammar feature is not enabled.
pub fn get_language(lang: SupportedLanguage) -> Option<Language> {
    match lang {
        #[cfg(feature = "lang-python")]
        SupportedLanguage::Python => Some(tree_sitter_python::LANGUAGE.into()),

        #[cfg(feature = "lang-javascript")]
        SupportedLanguage::JavaScript => Some(tree_sitter_javascript::LANGUAGE.into()),

        #[cfg(feature = "lang-typescript")]
        SupportedLanguage::TypeScript => Some(tree_sitter_typescript::LANGUAGE_TYPESCRIPT.into()),

        #[cfg(feature = "lang-typescript")]
        SupportedLanguage::Tsx => Some(tree_sitter_typescript::LANGUAGE_TSX.into()),

        #[cfg(feature = "lang-go")]
        SupportedLanguage::Go => Some(tree_sitter_go::LANGUAGE.into()),

        #[cfg(feature = "lang-rust")]
        SupportedLanguage::Rust => Some(tree_sitter_rust::LANGUAGE.into()),

        #[cfg(feature = "lang-java")]
        SupportedLanguage::Java => Some(tree_sitter_java::LANGUAGE.into()),

        #[cfg(feature = "lang-ruby")]
        SupportedLanguage::Ruby => Some(tree_sitter_ruby::LANGUAGE.into()),

        #[cfg(feature = "lang-c")]
        SupportedLanguage::C => Some(tree_sitter_c::LANGUAGE.into()),

        #[cfg(feature = "lang-cpp")]
        SupportedLanguage::Cpp => Some(tree_sitter_cpp::LANGUAGE.into()),

        #[cfg(feature = "lang-csharp")]
        SupportedLanguage::CSharp => Some(tree_sitter_c_sharp::LANGUAGE.into()),

        #[cfg(feature = "lang-php")]
        SupportedLanguage::Php => Some(tree_sitter_php::LANGUAGE_PHP.into()),

        #[cfg(feature = "lang-kotlin")]
        SupportedLanguage::Kotlin => Some(tree_sitter_kotlin::LANGUAGE.into()),

        #[cfg(feature = "lang-swift")]
        SupportedLanguage::Swift => Some(tree_sitter_swift::LANGUAGE.into()),

        #[cfg(feature = "lang-scala")]
        SupportedLanguage::Scala => Some(tree_sitter_scala::LANGUAGE.into()),

        #[cfg(feature = "lang-lua")]
        SupportedLanguage::Lua => Some(tree_sitter_lua::LANGUAGE.into()),

        #[cfg(feature = "lang-r")]
        SupportedLanguage::R => Some(tree_sitter_r::LANGUAGE.into()),

        #[cfg(feature = "lang-dart")]
        SupportedLanguage::Dart => Some(tree_sitter_dart::LANGUAGE.into()),

        #[cfg(feature = "lang-perl")]
        SupportedLanguage::Perl => Some(tree_sitter_perl::LANGUAGE.into()),

        #[cfg(feature = "lang-solidity")]
        SupportedLanguage::Solidity => Some(tree_sitter_solidity::LANGUAGE.into()),

        // If feature is not enabled, return None
        #[allow(unreachable_patterns)]
        _ => None,
    }
}

/// Parse source code with tree-sitter and return the syntax tree.
pub fn parse_source(lang: SupportedLanguage, source: &[u8]) -> Option<tree_sitter::Tree> {
    let ts_lang = get_language(lang)?;
    let mut parser = tree_sitter::Parser::new();
    parser.set_language(&ts_lang).ok()?;
    parser.parse(source, None)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extension_mapping_covers_common_types() {
        assert_eq!(language_for_extension("py"), Some(SupportedLanguage::Python));
        assert_eq!(language_for_extension("ts"), Some(SupportedLanguage::TypeScript));
        assert_eq!(language_for_extension("tsx"), Some(SupportedLanguage::Tsx));
        assert_eq!(language_for_extension("js"), Some(SupportedLanguage::JavaScript));
        assert_eq!(language_for_extension("jsx"), Some(SupportedLanguage::JavaScript));
        assert_eq!(language_for_extension("rb"), Some(SupportedLanguage::Ruby));
        assert_eq!(language_for_extension("go"), Some(SupportedLanguage::Go));
        assert_eq!(language_for_extension("rs"), Some(SupportedLanguage::Rust));
        assert_eq!(language_for_extension("java"), Some(SupportedLanguage::Java));
        assert_eq!(language_for_extension("cs"), Some(SupportedLanguage::CSharp));
        assert_eq!(language_for_extension("cpp"), Some(SupportedLanguage::Cpp));
        assert_eq!(language_for_extension("sol"), Some(SupportedLanguage::Solidity));
    }

    #[test]
    fn unknown_extension_returns_none() {
        assert_eq!(language_for_extension("xyz"), None);
        assert_eq!(language_for_extension(""), None);
        assert_eq!(language_for_extension("md"), None);
        assert_eq!(language_for_extension("json"), None);
    }

    #[test]
    fn extension_mapping_is_case_insensitive() {
        assert_eq!(language_for_extension("PY"), Some(SupportedLanguage::Python));
        assert_eq!(language_for_extension("Ts"), Some(SupportedLanguage::TypeScript));
        // R is special — .r and .R both map to R
        assert_eq!(language_for_extension("r"), Some(SupportedLanguage::R));
    }

    #[test]
    fn language_name_round_trips() {
        let langs = [
            SupportedLanguage::Python,
            SupportedLanguage::JavaScript,
            SupportedLanguage::TypeScript,
            SupportedLanguage::Go,
            SupportedLanguage::Rust,
            SupportedLanguage::Ruby,
        ];
        for lang in &langs {
            let name = lang.name();
            assert!(!name.is_empty(), "Language name should not be empty");
        }
    }

    #[cfg(feature = "lang-python")]
    #[test]
    fn get_language_returns_some_for_enabled_languages() {
        assert!(get_language(SupportedLanguage::Python).is_some());
    }

    #[cfg(feature = "lang-python")]
    #[test]
    fn parse_python_source() {
        let source = b"def hello():\n    print('world')\n";
        let tree = parse_source(SupportedLanguage::Python, source);
        assert!(tree.is_some());
        let tree = tree.unwrap();
        assert_eq!(tree.root_node().kind(), "module");
        assert!(!tree.root_node().has_error());
    }

    #[cfg(feature = "lang-typescript")]
    #[test]
    fn parse_typescript_source() {
        let source = b"function greet(name: string): void { console.log(name); }";
        let tree = parse_source(SupportedLanguage::TypeScript, source);
        assert!(tree.is_some());
        let tree = tree.unwrap();
        assert_eq!(tree.root_node().kind(), "program");
    }

    #[cfg(feature = "lang-python")]
    #[test]
    fn parse_empty_file() {
        let tree = parse_source(SupportedLanguage::Python, b"");
        assert!(tree.is_some());
        let tree = tree.unwrap();
        // Empty file still has a root node
        assert_eq!(tree.root_node().kind(), "module");
        assert_eq!(tree.root_node().child_count(), 0);
    }

    #[cfg(feature = "lang-python")]
    #[test]
    fn parse_file_with_syntax_errors_still_produces_tree() {
        let source = b"def broken(\n  this is not valid python {{{}}}";
        let tree = parse_source(SupportedLanguage::Python, source);
        assert!(tree.is_some());
        // Tree-sitter always produces a tree, even with errors
        let tree = tree.unwrap();
        assert!(tree.root_node().has_error());
    }
}
