use std::path::PathBuf;

use anyhow::{Context, Result};
use kodegraf_core::config::Config;
use kodegraf_core::graph::GraphStore;

/// Find the repo root by walking up from cwd looking for .git
fn find_repo_root() -> Result<PathBuf> {
    let mut dir = std::env::current_dir().context("Failed to get current directory")?;

    loop {
        if dir.join(".git").exists() {
            return Ok(dir);
        }
        if !dir.pop() {
            anyhow::bail!(
                "Not a git repository. Run `kodegraf init` from inside a git repo, \
                 or run `git init` first."
            );
        }
    }
}

pub fn run() -> Result<()> {
    let repo_root = find_repo_root()?;
    let config_dir = Config::config_dir(&repo_root);
    let config_path = Config::config_path(&repo_root);
    let db_path = Config::graph_db_path(&repo_root);

    // Create .kodegraf/ directory
    std::fs::create_dir_all(&config_dir)
        .with_context(|| format!("Failed to create {}", config_dir.display()))?;

    // Auto-detect and save config
    let config = Config::detect(&repo_root)?;
    config.save(&config_path)?;

    // Create empty graph database
    let _store = GraphStore::open(&db_path)?;

    println!("Initialized Kodegraf in {}", repo_root.display());
    println!();
    println!("  Config:   {}", config_path.strip_prefix(&repo_root).unwrap_or(&config_path).display());
    println!("  Database: {}", db_path.strip_prefix(&repo_root).unwrap_or(&db_path).display());
    println!("  Languages: {}", config.scan.languages.join(", "));
    println!();
    println!("Next steps:");
    println!("  kodegraf build     Build the knowledge graph");
    println!("  kodegraf install   Configure your AI coding tool");

    Ok(())
}
