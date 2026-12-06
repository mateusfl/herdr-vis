#!/usr/bin/env bash
set -euo pipefail
# Remove a CLI e os links da skill. As specs salvas ficam em ~/.local/share/herdr-vis.
BIN_DIR="${HERDR_VIS_BIN_DIR:-$HOME/.local/bin}"
AGENTS_SKILLS_DIR="${HERDR_VIS_SKILLS_DIR:-$HOME/.agents/skills}"
for link in "$BIN_DIR/herdr-vis" "$AGENTS_SKILLS_DIR/herdr-vis" \
  "$HOME/.claude/skills/herdr-vis" "$HOME/.codex/skills/herdr-vis" "$HOME/.gemini/skills/herdr-vis"; do
  if [[ -L "$link" ]]; then rm "$link" && echo "removido: $link"; fi
done
