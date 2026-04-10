mod tools;

use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use anyhow::Result;
use kodegraf_core::config::Config;
use kodegraf_core::graph::GraphStore;

/// Shared state for the MCP server.
pub struct ServerState {
    pub store: Arc<Mutex<GraphStore>>,
    pub config: Arc<Config>,
    pub repo_root: PathBuf,
}

impl ServerState {
    fn new() -> Result<Self> {
        let repo_root = find_repo_root()?;
        let config_path = Config::config_path(&repo_root);
        let db_path = Config::graph_db_path(&repo_root);

        let config = if config_path.exists() {
            Config::load(&config_path)?
        } else {
            Config::default()
        };

        let store = if db_path.exists() {
            GraphStore::open(&db_path)?
        } else {
            // Create the database if it doesn't exist
            std::fs::create_dir_all(Config::config_dir(&repo_root))?;
            GraphStore::open(&db_path)?
        };

        Ok(Self {
            store: Arc::new(Mutex::new(store)),
            config: Arc::new(config),
            repo_root,
        })
    }
}

fn find_repo_root() -> Result<PathBuf> {
    let mut dir = std::env::current_dir()?;
    loop {
        if dir.join(".git").exists() {
            return Ok(dir);
        }
        if !dir.pop() {
            // Fall back to cwd if not in a git repo
            return std::env::current_dir().map_err(Into::into);
        }
    }
}

#[tokio::main]
async fn main() -> Result<()> {
    // The MCP server runs over stdio.
    // For now, implement a minimal JSON-RPC handler that routes to our tools.
    // When rmcp's API stabilizes, replace with macro-driven registration.

    let state = ServerState::new()?;
    let state = Arc::new(state);

    // Read JSON-RPC requests from stdin, write responses to stdout
    tools::serve_stdio(state).await
}
