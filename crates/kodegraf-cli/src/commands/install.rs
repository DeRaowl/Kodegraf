use anyhow::{Context, Result};
use kodegraf_core::platforms;

pub fn run(platform_filter: Option<&str>, dry_run: bool) -> Result<()> {
    let repo_root = std::env::current_dir().context("Failed to get current directory")?;

    let platforms = if let Some(name) = platform_filter {
        // Target a specific platform
        let all = platforms::all_platforms();
        let matched: Vec<_> = all.into_iter().filter(|p| p.name == name).collect();
        if matched.is_empty() {
            let names: Vec<&str> = platforms::all_platforms().iter().map(|p| p.name).collect();
            anyhow::bail!(
                "Unknown platform '{}'. Supported: {}",
                name,
                names.join(", ")
            );
        }
        matched
    } else {
        // Auto-detect installed platforms
        platforms::detect_platforms()
    };

    if platforms.is_empty() {
        println!("No AI coding platforms detected.");
        println!();
        println!("Supported platforms:");
        for p in platforms::all_platforms() {
            println!("  {} ({})", p.name, p.display_name);
        }
        println!();
        println!("Install one of these, then run `kodegraf install` again.");
        println!("Or target a specific platform: `kodegraf install --platform claude-code`");
        return Ok(());
    }

    println!("Detected {} platform(s):", platforms.len());
    for p in &platforms {
        println!("  {} ({})", p.display_name, p.name);
    }
    println!();

    if dry_run {
        println!("[dry-run] Would write the following configurations:");
        println!();
        for p in &platforms {
            let entry = platforms::mcp_server_entry();
            println!("  {}: {}", p.display_name, serde_json::to_string_pretty(&entry)?);
        }
        println!();
        println!("Run without --dry-run to apply changes.");
        return Ok(());
    }

    // Write MCP configs
    for p in &platforms {
        let path = platforms::write_platform_config(p, &repo_root)?;
        println!("  Configured {} → {}", p.display_name, path.display());
    }
    println!();

    // Write CLAUDE.md instructions
    let claude_md_path = repo_root.join("CLAUDE.md");
    let instructions = platforms::generate_claude_md_instructions();

    if claude_md_path.exists() {
        let existing = std::fs::read_to_string(&claude_md_path)?;
        if !existing.contains("kodegraf_find") {
            // Append instructions if not already present
            let new_content = format!("{}\n\n{}", existing.trim_end(), instructions);
            std::fs::write(&claude_md_path, new_content)?;
            println!("  Updated CLAUDE.md with Kodegraf tool instructions");
        } else {
            println!("  CLAUDE.md already contains Kodegraf instructions (skipped)");
        }
    } else {
        std::fs::write(&claude_md_path, &instructions)?;
        println!("  Created CLAUDE.md with Kodegraf tool instructions");
    }

    println!();
    println!("Installation complete. Restart your AI coding tool to activate.");
    println!();
    println!("Next steps:");
    println!("  kodegraf build     Build the knowledge graph");
    println!("  kodegraf status    Verify the graph is populated");

    Ok(())
}
