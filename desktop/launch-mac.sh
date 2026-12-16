#!/bin/bash
# Called by KO-OpenSkydive.app on every launch: update to the latest main, refresh only the
# dependencies that changed, then start the Electron HUD (which spawns the daemon).
# Never blocks launch: offline, dirty tree, or a non-main branch just skips the update.
# Expects REPO and OPENSKYDIVE_CLAUDE_BIN from the app's launcher; the provider comes from Settings.
set -u

REPO="${REPO:?}"
LOG="$HOME/.openskydive/app.log"
ELECTRON="$REPO/desktop/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron"
mkdir -p "$HOME/.openskydive"
exec >>"$LOG" 2>&1
echo "---- $(date '+%F %T') launch"

notify() { osascript -e "display notification \"$1\" with title \"KO-OpenSkydive\"" >/dev/null 2>&1 || true; }
# ponytail: perl alarm because macOS ships no `timeout`; 5s keeps a dead network from stalling launch
with_timeout() { perl -e 'alarm shift; exec @ARGV' "$@"; }

update() {
  cd "$REPO" || return
  [ "${OPENSKYDIVE_NO_UPDATE:-0}" = "1" ] && { echo "update: disabled"; return; }
  [ "$(git rev-parse --abbrev-ref HEAD)" = "main" ] || { echo "update: skip, not on main"; return; }
  [ -z "$(git status --porcelain --untracked-files=no)" ] || { echo "update: skip, local changes"; return; }
  with_timeout 5 git fetch -q origin main || { echo "update: skip, fetch failed (offline?)"; return; }

  local old new changed
  old="$(git rev-parse HEAD)"
  git merge -q --ff-only origin/main || { echo "update: skip, local main diverged from origin"; return; }
  new="$(git rev-parse HEAD)"
  [ "$old" = "$new" ] && { echo "update: up to date ($new)"; return; }

  echo "update: $old -> $new"
  notify "새 버전으로 업데이트 중…"
  changed="$(git diff --name-only "$old" "$new")"
  if grep -q '^pyproject.toml$' <<<"$changed"; then
    if command -v uv >/dev/null; then uv pip install -q -p .venv/bin/python -e .
    else .venv/bin/python -m pip install -q -e .; fi
  fi
  if grep -qE '^desktop/package(-lock)?\.json$' <<<"$changed"; then
    (cd desktop && npm ci --no-audit --no-fund --loglevel=error)
  fi
  if grep -qE '^desktop/(src/|[^/]+\.html$|vite\.config\.ts$|package)' <<<"$changed"; then
    (cd desktop && npm run -s build:web)
  fi
}

update
[ -d "$REPO/desktop/dist" ] || (cd "$REPO/desktop" && npm run -s build:web)

export PYTHONPATH="$REPO"   # ponytail: macOS can re-hide the editable .pth (Py3.12 skips hidden .pth)
export OPENSKYDIVE_PYTHON="$REPO/.venv/bin/python"
cd "$REPO/desktop" && exec "$ELECTRON" .
