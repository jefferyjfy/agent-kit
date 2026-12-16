#!/usr/bin/env bash
# One-line macOS/Linux bootstrapper for jefferyjfy/agent-kit.
# Usage: curl -fsSL https://raw.githubusercontent.com/jefferyjfy/agent-kit/main/bootstrap.sh | bash
set -euo pipefail

REPO_URL="https://github.com/jefferyjfy/agent-kit.git"
KIT_DIR="${HOME}/.agent-kit-repo"

command -v git >/dev/null 2>&1 || { echo "git is required." >&2; exit 1; }
command -v node >/dev/null 2>&1 || { echo "Node.js (>=20) is required." >&2; exit 1; }

if [ -d "${KIT_DIR}/.git" ]; then
  echo "🔄 Updating existing agent-kit clone at ${KIT_DIR} ..."
  git -C "${KIT_DIR}" pull --ff-only
else
  echo "📦 Cloning ${REPO_URL} -> ${KIT_DIR} ..."
  git clone --depth 1 "${REPO_URL}" "${KIT_DIR}"
fi

echo "⚡ Running cross-harness installer..."
node "${KIT_DIR}/install.mjs" "$@"
