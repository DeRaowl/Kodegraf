mod tools;

use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use anyhow::Result;
use kodegraf_core::config::Config;
use kodegraf_core::graph::GraphStore;
use rmcp::handler::server::router::tool::ToolRouter;
use rmcp::handler::server::wrapper::Parameters;
use rmcp::model::*;
use rmcp::{schemars, tool, tool_handler, tool_router, ServerHandler, ServiceExt};

// ── Parameter structs ──

#[derive(Debug, serde::Deserialize, schemars::JsonSchema)]
pub struct FindParams {
    #[schemars(description = "Symbol name to search for")]
    pub query: String,
    #[schemars(description = "Max results")]
    pub limit: Option<u32>,
}

#[derive(Debug, serde::Deserialize, schemars::JsonSchema)]
pub struct SearchParams {
    #[schemars(description = "Search query")]
    pub query: String,
    #[schemars(description = "Max results")]
    pub limit: Option<u32>,
}

#[derive(Debug, serde::Deserialize, schemars::JsonSchema)]
pub struct TargetParams {
    #[schemars(description = "File path or qualified name")]
    pub target: String,
}

#[derive(Debug, serde::Deserialize, schemars::JsonSchema)]
pub struct CheckParams {
    #[schemars(description = "File path to validate")]
    pub file: String,
    #[schemars(description = "File content (if not reading from disk)")]
    pub source: Option<String>,
}

#[derive(Debug, serde::Deserialize, schemars::JsonSchema)]
pub struct FileParams {
    #[schemars(description = "File path")]
    pub file: String,
}

#[derive(Debug, serde::Deserialize, schemars::JsonSchema)]
pub struct EnumParams {
    #[schemars(description = "Enum name to look up")]
    pub enum_name: String,
}

#[derive(Debug, serde::Deserialize, schemars::JsonSchema)]
pub struct ImpactParams {
    #[schemars(description = "Changed file paths")]
    pub files: Vec<String>,
    #[schemars(description = "Max BFS depth")]
    pub max_depth: Option<u32>,
}

#[derive(Debug, serde::Deserialize, schemars::JsonSchema)]
pub struct BuildParams {
    #[schemars(description = "Build mode: full or incremental")]
    pub mode: Option<String>,
}

#[derive(Debug, serde::Deserialize, schemars::JsonSchema)]
pub struct InsightsParams {
    #[schemars(description = "Detail level: minimal or full")]
    pub detail_level: Option<String>,
}

#[derive(Debug, serde::Deserialize, schemars::JsonSchema)]
pub struct MinimalContextParams {
    #[schemars(description = "What you are doing (e.g. 'review PR', 'debug login timeout')")]
    pub task: Option<String>,
}

#[derive(Debug, serde::Deserialize, schemars::JsonSchema)]
pub struct QueryGraphParams {
    #[schemars(
        description = "Query pattern: callers_of, callees_of, imports_of, importers_of, tests_for, file_summary"
    )]
    pub pattern: String,
    #[schemars(description = "Target: function name, file path, or qualified name")]
    pub target: String,
}

#[derive(Debug, serde::Deserialize, schemars::JsonSchema)]
pub struct DetectChangesParams {
    #[schemars(description = "Git ref to diff against (default: HEAD~1)")]
    pub base: Option<String>,
}

#[derive(Debug, serde::Deserialize, schemars::JsonSchema)]
pub struct FindLargeParams {
    #[schemars(description = "Minimum line count to flag (default: 50)")]
    pub min_lines: Option<i64>,
    #[schemars(description = "Filter by kind: Function, Class, File")]
    pub kind: Option<String>,
    #[schemars(description = "Filter by file path substring")]
    pub file_pattern: Option<String>,
}

#[derive(Debug, serde::Deserialize, schemars::JsonSchema)]
pub struct DeadCodeParams {
    #[schemars(description = "Filter by kind: Function or Class")]
    pub kind: Option<String>,
}

#[derive(Debug, serde::Deserialize, schemars::JsonSchema)]
pub struct ListFlowsParams {
    #[schemars(description = "Sort by: criticality, depth, node_count (default: criticality)")]
    pub sort_by: Option<String>,
    #[schemars(description = "Max flows to return (default: 20)")]
    pub limit: Option<u32>,
}

#[derive(Debug, serde::Deserialize, schemars::JsonSchema)]
pub struct AffectedFlowsParams {
    #[schemars(description = "Git ref to diff against (default: HEAD~1)")]
    pub base: Option<String>,
}

// ── Server ──

#[derive(Clone)]
pub struct KodegrafServer {
    store: Arc<Mutex<GraphStore>>,
    config: Arc<Config>,
    repo_root: PathBuf,
    tool_router: ToolRouter<Self>,
}

impl KodegrafServer {
    pub fn new() -> Result<Self> {
        let repo_root = find_repo_root()?;
        let config_path = Config::config_path(&repo_root);
        let db_path = Config::graph_db_path(&repo_root);

        let config = if config_path.exists() {
            Config::load(&config_path)?
        } else {
            let config_dir = Config::config_dir(&repo_root);
            std::fs::create_dir_all(&config_dir)?;
            let cfg = Config::detect(&repo_root)?;
            cfg.save(&config_path)?;
            cfg
        };

        std::fs::create_dir_all(Config::config_dir(&repo_root))?;
        let store = GraphStore::open(&db_path)?;

        // Fast check if graph has data (no COUNT(*) full scan)
        let has_data: bool = store
            .connection()
            .query_row("SELECT EXISTS(SELECT 1 FROM nodes LIMIT 1)", [], |row| {
                row.get(0)
            })
            .unwrap_or(false);

        if !has_data {
            eprintln!("Kodegraf: auto-building graph...");
            let result = kodegraf_core::build::full_build(&repo_root, &config, &store)?;
            eprintln!("Kodegraf: built {} files.", result.files_parsed);
        }

        Ok(Self {
            store: Arc::new(Mutex::new(store)),
            config: Arc::new(config),
            repo_root,
            tool_router: Self::tool_router(),
        })
    }
}

// ── Tool implementations (separate impl block for #[tool_router]) ──

#[tool_router]
impl KodegrafServer {
    #[tool(
        description = "PREFERRED over Grep/Glob. Find functions, classes, types by name. Returns signatures, file paths, line numbers."
    )]
    fn kodegraf_find(&self, Parameters(params): Parameters<FindParams>) -> String {
        let limit = params.limit.unwrap_or(10) as usize;
        let store = match self.store.lock() {
            Ok(s) => s,
            Err(e) => return format!("Error: {}", e),
        };
        let results = match store.search_nodes(&params.query, limit) {
            Ok(r) => r,
            Err(e) => return format!("Error: {}", e),
        };

        if results.is_empty() {
            return format!(
                "No symbols found matching '{}'. Try a different query.",
                params.query
            );
        }

        let mut out = format!(
            "Found {} symbol(s) matching '{}':\n",
            results.len(),
            params.query
        );
        for n in &results {
            out.push_str(&format!(
                "  {} {} ({})",
                n.kind.as_str(),
                n.qualified_name,
                n.language.as_deref().unwrap_or("?")
            ));
            if let Some(sig) = &n.signature {
                out.push_str(&format!(" — {}", sig));
            }
            if let (Some(s), Some(e)) = (n.line_start, n.line_end) {
                out.push_str(&format!(" [{}:{}-{}]", n.file_path, s, e));
            }
            out.push('\n');
        }
        out
    }

    #[tool(
        description = "PREFERRED over Grep for codebase search. Searches the knowledge graph across functions, classes, files."
    )]
    fn kodegraf_search(&self, Parameters(params): Parameters<SearchParams>) -> String {
        let limit = params.limit.unwrap_or(20) as usize;
        let store = match self.store.lock() {
            Ok(s) => s,
            Err(e) => return format!("Error: {}", e),
        };
        let results = match store.search_nodes(&params.query, limit) {
            Ok(r) => r,
            Err(e) => return format!("Error: {}", e),
        };

        if results.is_empty() {
            return format!("No results for '{}'. Try different keywords.", params.query);
        }

        let mut out = format!("{} results for '{}':\n", results.len(), params.query);
        for n in &results {
            out.push_str(&format!(
                "  {} {} ({}:{}-{})\n",
                n.kind.as_str(),
                n.qualified_name,
                n.file_path,
                n.line_start.unwrap_or(0),
                n.line_end.unwrap_or(0)
            ));
        }
        out
    }

    #[tool(
        description = "PREFERRED over Read for understanding imports. Shows what a file depends on."
    )]
    fn kodegraf_deps(&self, Parameters(params): Parameters<TargetParams>) -> String {
        let store = match self.store.lock() {
            Ok(s) => s,
            Err(e) => return format!("Error: {}", e),
        };
        tools::handlers::handle_deps_inner(&params.target, &store)
    }

    #[tool(
        description = "PREFERRED over Grep for reverse dependencies. Shows what imports this file."
    )]
    fn kodegraf_dependents(&self, Parameters(params): Parameters<TargetParams>) -> String {
        let store = match self.store.lock() {
            Ok(s) => s,
            Err(e) => return format!("Error: {}", e),
        };
        tools::handlers::handle_dependents_inner(&params.target, &store)
    }

    #[tool(
        description = "Compute blast radius of changed files. Shows transitively affected files."
    )]
    fn kodegraf_impact(&self, Parameters(params): Parameters<ImpactParams>) -> String {
        let depth = params.max_depth.unwrap_or(2) as usize;
        let store = match self.store.lock() {
            Ok(s) => s,
            Err(e) => return format!("Error: {}", e),
        };
        tools::handlers::handle_impact_inner(&params.files, depth, &store)
    }

    #[tool(
        description = "MUST USE after writing/editing files. Validates imports, signatures, enum values."
    )]
    fn kodegraf_check(&self, Parameters(params): Parameters<CheckParams>) -> String {
        let source = if let Some(src) = params.source {
            src
        } else {
            let full_path = self.repo_root.join(&params.file);
            match std::fs::read_to_string(&full_path) {
                Ok(s) => s,
                Err(e) => return format!("Error reading {}: {}", params.file, e),
            }
        };
        let store = match self.store.lock() {
            Ok(s) => s,
            Err(e) => return format!("Error: {}", e),
        };
        let results = kodegraf_checks::run_all_checks(
            &params.file,
            &source,
            &store,
            &self.config.checks.severities,
        );
        if results.is_empty() {
            "All checks passed.".to_string()
        } else {
            kodegraf_checks::format_results(&results)
        }
    }

    #[tool(
        description = "PREFERRED over Read for file exports. Lists functions, types, constants a file exports."
    )]
    fn kodegraf_exports(&self, Parameters(params): Parameters<FileParams>) -> String {
        let store = match self.store.lock() {
            Ok(s) => s,
            Err(e) => return format!("Error: {}", e),
        };
        tools::handlers::handle_exports_inner(&params.file, &store)
    }

    #[tool(
        description = "Get valid enum values. NEVER guess enum values — always look them up here."
    )]
    fn kodegraf_enum_values(&self, Parameters(params): Parameters<EnumParams>) -> String {
        let store = match self.store.lock() {
            Ok(s) => s,
            Err(e) => return format!("Error: {}", e),
        };
        tools::handlers::handle_enum_values_inner(&params.enum_name, &store)
    }

    #[tool(description = "Build or update the knowledge graph.")]
    fn kodegraf_build(&self, Parameters(params): Parameters<BuildParams>) -> String {
        let mode = params.mode.as_deref().unwrap_or("incremental");
        let store = match self.store.lock() {
            Ok(s) => s,
            Err(e) => return format!("Error: {}", e),
        };
        let result = match mode {
            "full" => kodegraf_core::build::full_build(&self.repo_root, &self.config, &store),
            _ => kodegraf_core::build::incremental_update(
                &self.repo_root,
                &self.config,
                &store,
                "HEAD~1",
            ),
        };
        match result {
            Ok(r) => format!(
                "Build complete. {} files parsed. {} nodes, {} edges.",
                r.files_parsed, r.nodes_created, r.edges_created
            ),
            Err(e) => format!("Build error: {}", e),
        }
    }

    #[tool(description = "Quality metrics and failure patterns.")]
    fn kodegraf_insights(&self, Parameters(_params): Parameters<InsightsParams>) -> String {
        let store = match self.store.lock() {
            Ok(s) => s,
            Err(e) => return format!("Error: {}", e),
        };
        tools::handlers::handle_insights_inner(&store)
    }

    #[tool(
        description = "Ultra-compact context (~100 tokens). Call this FIRST for any task. Returns graph stats, key entities, and which tool to call next."
    )]
    fn kodegraf_context(&self, Parameters(params): Parameters<MinimalContextParams>) -> String {
        let store = match self.store.lock() {
            Ok(s) => s,
            Err(e) => return format!("Error: {}", e),
        };
        tools::handlers::handle_minimal_context(&store, &self.repo_root, params.task.as_deref())
    }

    #[tool(
        description = "Query code relationships: callers_of, callees_of, imports_of, importers_of, tests_for, file_summary. More precise than Grep for tracing code paths."
    )]
    fn kodegraf_query(&self, Parameters(params): Parameters<QueryGraphParams>) -> String {
        let store = match self.store.lock() {
            Ok(s) => s,
            Err(e) => return format!("Error: {}", e),
        };
        tools::handlers::handle_query_graph(&params.pattern, &params.target, &store)
    }

    #[tool(
        description = "Risk-scored change analysis. Maps git diff to affected functions, test gaps, and review priorities."
    )]
    fn kodegraf_changes(&self, Parameters(params): Parameters<DetectChangesParams>) -> String {
        let store = match self.store.lock() {
            Ok(s) => s,
            Err(e) => return format!("Error: {}", e),
        };
        tools::handlers::handle_detect_changes(&store, &self.repo_root, params.base.as_deref())
    }

    #[tool(
        description = "Find functions or classes exceeding a line-count threshold. For decomposition audits and code quality."
    )]
    fn kodegraf_large(&self, Parameters(params): Parameters<FindLargeParams>) -> String {
        let store = match self.store.lock() {
            Ok(s) => s,
            Err(e) => return format!("Error: {}", e),
        };
        tools::handlers::handle_find_large(
            &store,
            params.min_lines,
            params.kind.as_deref(),
            params.file_pattern.as_deref(),
        )
    }

    #[tool(
        description = "Find unreferenced functions/classes — no callers, no tests, not imported. Helps clean up dead code."
    )]
    fn kodegraf_dead_code(&self, Parameters(params): Parameters<DeadCodeParams>) -> String {
        let store = match self.store.lock() {
            Ok(s) => s,
            Err(e) => return format!("Error: {}", e),
        };
        tools::handlers::handle_dead_code(&store, params.kind.as_deref())
    }

    #[tool(
        description = "List execution flows sorted by criticality. Shows entry points, call chain depth, and risk scores. Use to understand critical code paths."
    )]
    fn kodegraf_flows(&self, Parameters(params): Parameters<ListFlowsParams>) -> String {
        let store = match self.store.lock() {
            Ok(s) => s,
            Err(e) => return format!("Error: {}", e),
        };
        tools::handlers::handle_list_flows(&store, params.sort_by.as_deref(), params.limit)
    }

    #[tool(
        description = "Find execution flows affected by current git changes. Shows which user-facing paths are impacted. Critical for code review."
    )]
    fn kodegraf_affected_flows(
        &self,
        Parameters(params): Parameters<AffectedFlowsParams>,
    ) -> String {
        let store = match self.store.lock() {
            Ok(s) => s,
            Err(e) => return format!("Error: {}", e),
        };
        tools::handlers::handle_affected_flows(&store, &self.repo_root, params.base.as_deref())
    }
}

// ── ServerHandler ──

#[tool_handler]
impl ServerHandler for KodegrafServer {
    fn get_info(&self) -> ServerInfo {
        ServerInfo::new(ServerCapabilities::builder().enable_tools().build()).with_instructions(
            "Kodegraf knowledge graph. ALWAYS use these tools BEFORE Grep/Glob/Read.",
        )
    }

    /// Override list_tools to strip `$schema` from inputSchema.
    /// schemars 1.x generates draft-2020-12 schemas with `$schema` and `type: ["string","null"]`.
    /// Claude Code expects draft-07 style schemas (no $schema, uses anyOf for nullable).
    /// Without this fix, Claude Code silently drops all tools.
    fn list_tools(
        &self,
        _request: Option<PaginatedRequestParams>,
        _context: rmcp::service::RequestContext<rmcp::RoleServer>,
    ) -> impl std::future::Future<Output = Result<ListToolsResult, ErrorData>>
           + rmcp::service::MaybeSendFuture
           + '_ {
        std::future::ready(Ok({
            let tools = self
                .tool_router
                .list_all()
                .into_iter()
                .map(|t| {
                    // Strip $schema and title from inputSchema.
                    // schemars 1.x generates draft-2020-12 with these fields.
                    // Claude Code expects draft-07 style (no $schema, no title).
                    let mut schema = (*t.input_schema).clone();
                    schema.remove("$schema");
                    schema.remove("title");
                    let name = t.name.to_string();
                    let desc = t.description.clone().unwrap_or_default().to_string();
                    Tool::new(name, desc, schema)
                })
                .collect();
            ListToolsResult {
                tools,
                ..Default::default()
            }
        }))
    }
}

fn find_repo_root() -> Result<PathBuf> {
    let mut dir = std::env::current_dir()?;
    loop {
        if dir.join(".git").exists() {
            return Ok(dir);
        }
        if !dir.pop() {
            return std::env::current_dir().map_err(Into::into);
        }
    }
}

#[tokio::main]
async fn main() -> Result<()> {
    let server = KodegrafServer::new()?;
    let service = server.serve(rmcp::transport::stdio()).await?;
    service.waiting().await?;
    Ok(())
}
