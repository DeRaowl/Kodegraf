#!/bin/bash
# Kodegraf installer — downloads pre-built binaries from GitHub Releases
# Usage: curl -fsSL https://raw.githubusercontent.com/DeRaowl/Kodegraf/main/install.sh | bash

set -euo pipefail

REPO="DeRaowl/Kodegraf"
INSTALL_DIR="${KODEGRAF_INSTALL_DIR:-$HOME/.local/bin}"

# Detect platform
OS="$(uname -s)"
ARCH="$(uname -m)"

case "$OS-$ARCH" in
  Linux-x86_64)   TARGET="x86_64-unknown-linux-gnu" ;;
  Linux-aarch64)   TARGET="aarch64-unknown-linux-gnu" ;;
  Darwin-x86_64)   TARGET="x86_64-apple-darwin" ;;
  Darwin-arm64)    TARGET="aarch64-apple-darwin" ;;
  *) echo "Unsupported platform: $OS-$ARCH"; exit 1 ;;
esac

# Get latest release
LATEST=$(curl -fsSL "https://api.github.com/repos/$REPO/releases/latest" | grep '"tag_name"' | cut -d'"' -f4)
if [ -z "$LATEST" ]; then
  echo "No releases found. Install from source instead:"
  echo "  cargo install --git https://github.com/$REPO kodegraf-cli"
  echo "  cargo install --git https://github.com/$REPO kodegraf-mcp"
  exit 1
fi

URL="https://github.com/$REPO/releases/download/$LATEST/kodegraf-$TARGET.tar.gz"

echo "Installing Kodegraf $LATEST for $TARGET..."
echo "  → $INSTALL_DIR"

mkdir -p "$INSTALL_DIR"
curl -fsSL "$URL" | tar xz -C "$INSTALL_DIR"

chmod +x "$INSTALL_DIR/kodegraf" "$INSTALL_DIR/kodegraf-mcp"

echo ""
echo "Installed:"
echo "  $INSTALL_DIR/kodegraf"
echo "  $INSTALL_DIR/kodegraf-mcp"
echo ""

# Check if INSTALL_DIR is in PATH
if ! echo "$PATH" | tr ':' '\n' | grep -q "^$INSTALL_DIR$"; then
  echo "Add to PATH (add to ~/.bashrc or ~/.zshrc):"
  echo "  export PATH=\"$INSTALL_DIR:\$PATH\""
  echo ""
fi

echo "Quick start:"
echo "  cd your-project"
echo "  kodegraf install"
echo ""
echo "Done."
