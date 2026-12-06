#!/usr/bin/env bash
set -euo pipefail

# herdr-vis: instala a CLI e a skill a partir deste checkout.
#
# Uso:
#   ./install.sh                 instala dependências, liga a CLI e registra a skill
#   ./install.sh --bin-dir DIR   onde fica o comando (padrão: ~/.local/bin)
#
# Tudo aponta para este checkout (symlinks): um git pull atualiza a instalação.

BIN_DIR="${HERDR_VIS_BIN_DIR:-$HOME/.local/bin}"
AGENTS_SKILLS_DIR="${HERDR_VIS_SKILLS_DIR:-$HOME/.agents/skills}"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --bin-dir) BIN_DIR="$2"; shift 2 ;;
    -h|--help) sed -n '3,9p' "$0"; exit 0 ;;
    *) echo "opção desconhecida: $1" >&2; exit 1 ;;
  esac
done

info() { printf '\033[1;34m==>\033[0m %s\n' "$*"; }
ok()   { printf '\033[1;32m  ✓\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33m  !\033[0m %s\n' "$*"; }

SRC_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
command -v bun >/dev/null 2>&1 || { echo "erro: precisa do Bun (https://bun.sh)" >&2; exit 1; }

info "Dependências"
(cd "$SRC_DIR" && bun install --frozen-lockfile --production >/dev/null)
ok "tui instalado em $SRC_DIR/node_modules"

info "CLI"
mkdir -p "$BIN_DIR"
chmod +x "$SRC_DIR/src/cli.ts"
ln -sfn "$SRC_DIR/src/cli.ts" "$BIN_DIR/herdr-vis"
ok "$BIN_DIR/herdr-vis"
case ":$PATH:" in *":$BIN_DIR:"*) ;; *) warn "$BIN_DIR não está no PATH" ;; esac

info "Skill"
mkdir -p "$AGENTS_SKILLS_DIR"
ln -sfn "$SRC_DIR/skill" "$AGENTS_SKILLS_DIR/herdr-vis"
ok "$AGENTS_SKILLS_DIR/herdr-vis"
for dir in "$HOME/.claude/skills" "$HOME/.codex/skills" "$HOME/.gemini/skills"; do
  if [[ -d "$(dirname "$dir")" ]]; then
    mkdir -p "$dir"
    ln -sfn "$AGENTS_SKILLS_DIR/herdr-vis" "$dir/herdr-vis"
    ok "$dir/herdr-vis"
  fi
done

info "Conferindo"
"$BIN_DIR/herdr-vis" check "$SRC_DIR/examples/catalogo.json"
if command -v herdr-app >/dev/null 2>&1; then
  ok "Herdr encontrado: herdr-vis show catalogo $SRC_DIR/examples/catalogo.json abre o exemplo"
else
  warn "herdr-app não encontrado: os painéis abrem pelo hc (hc attach vis-<id>) ou com herdr-vis render"
fi
