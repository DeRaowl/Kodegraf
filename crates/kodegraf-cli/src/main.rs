mod commands;

use clap::Parser;

#[derive(Parser)]
#[command(
    name = "kodegraf",
    version,
    about = "Structural code intelligence for AI coding assistants",
    long_about = "Kodegraf builds a knowledge graph of your codebase, validates AI-written code \
                  at write-time, and learns from failure patterns to prevent recurring mistakes."
)]
struct Cli {
    #[command(subcommand)]
    command: Commands,
}

#[derive(clap::Subcommand)]
enum Commands {
    /// Initialize Kodegraf in the current project
    Init,
    /// Build the knowledge graph (full parse)
    Build,
    /// Incrementally update the graph (changed files only)
    Update,
    /// Show graph statistics
    Status,
    /// Find a symbol by name
    Find {
        /// Symbol name to search for
        query: String,
    },
    /// Show dependencies of a file
    Deps {
        /// File path to check
        file: String,
    },
    /// Show what depends on a file (reverse dependencies)
    Dependents {
        /// File path to check
        file: String,
    },
    /// Show blast radius for current changes
    Impact,
    /// Validate a file against the graph (DiffGuard)
    Check {
        /// File path to validate
        file: String,
    },
    /// Show quality insights and failure patterns
    Insights {
        /// Output as JSON
        #[arg(long)]
        json: bool,
    },
    /// Auto-detect and configure AI coding platforms
    Install {
        /// Target a specific platform
        #[arg(long)]
        platform: Option<String>,
        /// Preview changes without writing
        #[arg(long)]
        dry_run: bool,
    },
    /// Generate CLAUDE.md rules from failure patterns
    GenerateRules,
    /// Start the MCP server
    Serve,
    /// Hook subcommands (for PostToolUse and SessionStart events)
    Hook {
        #[command(subcommand)]
        event: HookEvent,
    },
}

#[derive(clap::Subcommand)]
enum HookEvent {
    /// PostToolUse hook — validates AI-written code
    PostToolUse,
    /// SessionStart hook — update graph if HEAD changed
    SessionStart,
}

fn main() -> anyhow::Result<()> {
    let cli = Cli::parse();

    match cli.command {
        Commands::Init => commands::init::run(),
        Commands::Build => commands::build::run(),
        Commands::Status => commands::status::run(),
        Commands::Update => commands::build::run_update(),
        Commands::Find { query } => commands::find::run(&query),
        Commands::Deps { file } => commands::deps::run(&file),
        Commands::Dependents { file } => commands::dependents::run(&file),
        Commands::Impact => commands::impact::run(),
        Commands::Check { file } => commands::check::run(&file),
        Commands::Insights { json } => commands::insights::run(json),
        Commands::GenerateRules => commands::generate_rules::run(),
        Commands::Install { .. } => {
            eprintln!("kodegraf install — not yet implemented (Phase E)");
            Ok(())
        }
        Commands::Serve => {
            eprintln!("kodegraf serve — not yet implemented (Phase E)");
            Ok(())
        }
        Commands::Hook { event } => match event {
            HookEvent::PostToolUse => commands::hook::run_post_tool_use(),
            HookEvent::SessionStart => commands::hook::run_session_start(),
        },
    }
}
