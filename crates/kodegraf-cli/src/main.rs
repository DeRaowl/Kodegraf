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
        Commands::Update => {
            eprintln!("kodegraf update — not yet implemented (Phase B)");
            Ok(())
        }
        Commands::Find { query } => {
            eprintln!("kodegraf find '{}' — not yet implemented (Phase B)", query);
            Ok(())
        }
        Commands::Deps { file } => {
            eprintln!("kodegraf deps '{}' — not yet implemented (Phase B)", file);
            Ok(())
        }
        Commands::Dependents { file } => {
            eprintln!("kodegraf dependents '{}' — not yet implemented (Phase B)", file);
            Ok(())
        }
        Commands::Impact => {
            eprintln!("kodegraf impact — not yet implemented (Phase B)");
            Ok(())
        }
        Commands::Check { file } => {
            eprintln!("kodegraf check '{}' — not yet implemented (Phase C)", file);
            Ok(())
        }
        Commands::Insights { .. } => {
            eprintln!("kodegraf insights — not yet implemented (Phase D)");
            Ok(())
        }
        Commands::Install { .. } => {
            eprintln!("kodegraf install — not yet implemented (Phase E)");
            Ok(())
        }
        Commands::Serve => {
            eprintln!("kodegraf serve — not yet implemented (Phase E)");
            Ok(())
        }
        Commands::Hook { event } => match event {
            HookEvent::PostToolUse => {
                eprintln!("kodegraf hook post-tool-use — not yet implemented (Phase E)");
                Ok(())
            }
            HookEvent::SessionStart => {
                eprintln!("kodegraf hook session-start — not yet implemented (Phase E)");
                Ok(())
            }
        },
    }
}
