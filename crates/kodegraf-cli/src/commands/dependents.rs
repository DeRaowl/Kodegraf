use anyhow::{Context, Result};
use kodegraf_core::config::Config;
use kodegraf_core::graph::GraphStore;
use kodegraf_core::models::EdgeKind;

pub fn run(file: &str) -> Result<()> {
    let repo_root = std::env::current_dir().context("Failed to get current directory")?;
    let db_path = Config::graph_db_path(&repo_root);

    if !db_path.exists() {
        anyhow::bail!("Graph not built. Run `kodegraf init && kodegraf build` first.");
    }

    let store = GraphStore::open(&db_path)?;
    let edges = store.get_edges_for(file)?;

    let dependents: Vec<_> = edges
        .iter()
        .filter(|e| e.kind == EdgeKind::ImportsFrom && e.target_qualified == file)
        .collect();

    if dependents.is_empty() {
        println!("Nothing depends on {}.", file);
        return Ok(());
    }

    println!("Dependents of {} ({} files):", file, dependents.len());
    for edge in &dependents {
        println!("  ← {}", edge.source_qualified);
    }

    Ok(())
}
