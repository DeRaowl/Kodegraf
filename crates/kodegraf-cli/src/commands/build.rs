use anyhow::{Context, Result};
use kodegraf_core::config::Config;
use kodegraf_core::graph::GraphStore;

use super::init;

pub fn run() -> Result<()> {
    let repo_root = std::env::current_dir().context("Failed to get current directory")?;
    let config_path = Config::config_path(&repo_root);
    let db_path = Config::graph_db_path(&repo_root);

    // Check if initialized
    if !config_path.exists() {
        anyhow::bail!(
            "Kodegraf is not initialized in this project.\n\
             Run `kodegraf init` first."
        );
    }

    let _config = Config::load(&config_path)?;
    let store = GraphStore::open(&db_path)?;

    // TODO: Phase B — wire tree-sitter parsing here
    // For now, just update metadata to mark that a build happened
    store.set_metadata("last_built", &chrono_now())?;
    store.set_metadata("build_type", "full")?;

    let stats = store.get_stats()?;
    println!("Build complete.");
    println!("  Nodes: {}", stats.total_nodes);
    println!("  Edges: {}", stats.total_edges);
    println!("  Languages: {}", if stats.languages.is_empty() {
        "(none — parser not yet wired)".to_string()
    } else {
        stats.languages.join(", ")
    });

    Ok(())
}

/// Simple timestamp without pulling in the chrono crate.
fn chrono_now() -> String {
    // Use std::time for a basic ISO-ish timestamp
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs();
    format!("{}", now)
}
