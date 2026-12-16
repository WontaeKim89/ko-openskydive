#!/bin/bash
# One-shot macOS installer for KO-OpenSkydive (Korean fork of wr-web/openskydive with Claude / ChatGPT
# subscription login). Sets up Python + Electron deps and creates ~/Applications/KO-OpenSkydive.app;
# after this, open "KO-OpenSkydive" from Spotlight/Launchpad like any other app.
#
#   ./install-mac.sh                                  # from a checkout
#   curl -fsSL https://raw.githubusercontent.com/WontaeKim89/ko-openskydive/main/install-mac.sh | bash
#
# Env: PROVIDER (default claude-code), OPENSKYDIVE_SRC (app source copy, default ~/.openskydive/src), APP_DIR (default ~/Applications)
# Safe to re-run: it updates deps and rebuilds the app.
set -euo pipefail

REPO_URL="${REPO_URL:-https://github.com/WontaeKim89/ko-openskydive}"
PROVIDER="${PROVIDER:-claude-code}"
APP="${APP_DIR:-$HOME/Applications}/KO-OpenSkydive.app"
export PATH="$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"

say() { printf '\033[1;34m==>\033[0m %s\n' "$*"; }
die() { printf '\033[1;31merror:\033[0m %s\n' "$*" >&2; exit 1; }

[ "$(uname)" = "Darwin" ] || die "macOS only"

# 1. Source. The app always runs from its own copy in ~/.openskydive/src, never from a dev checkout:
#    apps opened from Finder may not read ~/Desktop or ~/Documents (macOS privacy), and the copy's
#    main branch stays clean so every launch can auto-update it from REPO_URL.
command -v git >/dev/null || die "git not found (xcode-select --install)"
REPO="${OPENSKYDIVE_SRC:-$HOME/.openskydive/src}"
CHECKOUT=""
if [ -f "${BASH_SOURCE[0]:-}" ] && [ -f "$(dirname "${BASH_SOURCE[0]}")/pyproject.toml" ]; then
  CHECKOUT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
fi
SEED="${CHECKOUT:-$REPO_URL}"   # a checkout seeds its unpushed main commits too
if [ -d "$REPO/.git" ]; then
  say "updating $REPO"
  git -C "$REPO" fetch -q "$SEED" main && git -C "$REPO" merge -q --ff-only FETCH_HEAD \
    || die "$REPO has diverged from $SEED main — move it aside and re-run"
else
  say "copying source into $REPO"
  mkdir -p "$(dirname "$REPO")"
  git clone -q -b main "$SEED" "$REPO"
fi
git -C "$REPO" remote set-url origin "$REPO_URL"

# 2. Prerequisites.
command -v npm >/dev/null || die "Node.js not found (brew install node)"
CLAUDE_BIN="$(command -v claude || true)"   # Claude Pro/Max subscription
CODEX_BIN="$(command -v codex || true)"     # ChatGPT Plus/Pro subscription
if [ -z "$CLAUDE_BIN$CODEX_BIN" ]; then
  echo "note: neither claude nor codex CLI found — subscriptions unavailable, API keys still work."
fi

# 3. Python venv + package.
say "installing Python package"
if command -v uv >/dev/null; then
  [ -x "$REPO/.venv/bin/python" ] || uv venv -q -p 3.12 "$REPO/.venv"
  uv pip install -q -p "$REPO/.venv/bin/python" -e "$REPO"
else
  PY="$(command -v python3 || true)"
  [ -n "$PY" ] && "$PY" -c 'import sys; sys.exit(sys.version_info < (3, 10))' || die "need uv or python3 >= 3.10 (brew install uv)"
  [ -x "$REPO/.venv/bin/python" ] || "$PY" -m venv "$REPO/.venv"
  "$REPO/.venv/bin/python" -m pip install -q -e "$REPO"
fi

# 4. Electron HUD.
say "installing desktop app (Electron)"
(cd "$REPO/desktop" && npm ci --no-audit --no-fund --loglevel=error && npm run -s build:web >/dev/null)
ELECTRON="$REPO/desktop/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron"
[ -x "$ELECTRON" ] || die "Electron binary missing after npm ci"

# 5. App bundle: a thin launcher; the HUD spawns the local daemon and stops it on quit.
say "creating $APP"
rm -rf "$APP" "$(dirname "$APP")/OpenSkydive.app"   # also drop the pre-rename app
mkdir -p "$APP/Contents/MacOS"
cat > "$APP/Contents/Info.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleName</key><string>KO-OpenSkydive</string>
  <key>CFBundleIdentifier</key><string>local.ko-openskydive.launcher</string>
  <key>CFBundleExecutable</key><string>launcher</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>0.1.0</string>
  <key>LSUIElement</key><true/>
</dict></plist>
EOF

# Apps opened from Finder get a bare PATH and no shell profile, so bake in absolute paths.
# The real launch logic (auto-update + start) lives in the repo so it updates with git pull.
TOOL_PATH="$(dirname "$(command -v npm)"):$(dirname "$(command -v git)")"
command -v uv >/dev/null && TOOL_PATH="$TOOL_PATH:$(dirname "$(command -v uv)")"
cat > "$APP/Contents/MacOS/launcher" <<EOF
#!/bin/bash
export PATH="$TOOL_PATH:\$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin"
export REPO="$REPO"
export OPENSKYDIVE_CLAUDE_BIN="$CLAUDE_BIN"
export OPENSKYDIVE_CODEX_BIN="$CODEX_BIN"
exec /bin/bash "$REPO/desktop/launch-mac.sh"
EOF
chmod +x "$APP/Contents/MacOS/launcher"
# Seed the provider only on first install; afterwards the Settings window owns this choice.
"$REPO/.venv/bin/python" - "$PROVIDER" <<'PY'
import json, sys
from pathlib import Path
cfg = Path.home() / ".openskydive" / "config.json"
data = json.loads(cfg.read_text()) if cfg.exists() else {}
if not data.get("provider"):
    data["provider"] = sys.argv[1]
    cfg.parent.mkdir(parents=True, exist_ok=True)
    cfg.write_text(json.dumps(data, indent=2))
PY
codesign --force --sign - "$APP" >/dev/null 2>&1 || true

cat <<EOF

✅ Installed $APP (provider: $PROVIDER)

  Open:   Spotlight (⌘ Space) → "KO-OpenSkydive"
  First run: allow Screen Recording + Accessibility for "Electron"
             (System Settings → Privacy & Security), then reopen the app.
  Keys:   ⌘/Ctrl+Shift+Space type · Ctrl+Shift+V voice · Esc Esc stop
  Quit:   menu-bar tray icon → Quit (the background daemon stops too)
  Update: automatic — every launch pulls the latest main (skipped when offline,
          on another branch, or with local changes; OPENSKYDIVE_NO_UPDATE=1 to disable)
  Logs:   ~/.openskydive/app.log
EOF
