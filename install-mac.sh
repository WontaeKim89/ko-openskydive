#!/bin/bash
# One-shot macOS installer: sets up Python + Electron deps and creates ~/Applications/OpenSkydive.app.
# After this, open "OpenSkydive" from Spotlight/Launchpad like any other app.
#
#   ./install-mac.sh                                  # from a checkout
#   curl -fsSL https://raw.githubusercontent.com/WontaeKim89/openskydive/main/install-mac.sh | bash
#
# Env: PROVIDER (default claude-code), OPENSKYDIVE_SRC (clone dir when piped), APP_DIR (default ~/Applications)
# Safe to re-run: it updates deps and rebuilds the app.
set -euo pipefail

REPO_URL="${REPO_URL:-https://github.com/WontaeKim89/openskydive}"
PROVIDER="${PROVIDER:-claude-code}"
APP="${APP_DIR:-$HOME/Applications}/OpenSkydive.app"
export PATH="$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"

say() { printf '\033[1;34m==>\033[0m %s\n' "$*"; }
die() { printf '\033[1;31merror:\033[0m %s\n' "$*" >&2; exit 1; }

[ "$(uname)" = "Darwin" ] || die "macOS only"

# 1. Source: this checkout, or clone when run through curl | bash.
if [ -f "${BASH_SOURCE[0]:-}" ] && [ -f "$(dirname "${BASH_SOURCE[0]}")/pyproject.toml" ]; then
  REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
else
  REPO="${OPENSKYDIVE_SRC:-$HOME/.openskydive/src}"
  command -v git >/dev/null || die "git not found (xcode-select --install)"
  if [ -d "$REPO/.git" ]; then say "updating $REPO"; git -C "$REPO" pull --ff-only
  else say "cloning into $REPO"; git clone --depth 1 "$REPO_URL" "$REPO"; fi
fi

# 2. Prerequisites.
command -v npm >/dev/null || die "Node.js not found (brew install node)"
if [ "$PROVIDER" = "claude-code" ]; then
  CLAUDE_BIN="$(command -v claude || true)"
  [ -n "$CLAUDE_BIN" ] || die "claude CLI not found — install Claude Code and run 'claude' once to log in"
else
  CLAUDE_BIN=""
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
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS"
cat > "$APP/Contents/Info.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleName</key><string>OpenSkydive</string>
  <key>CFBundleIdentifier</key><string>local.openskydive.launcher</string>
  <key>CFBundleExecutable</key><string>launcher</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>0.1.0</string>
  <key>LSUIElement</key><true/>
</dict></plist>
EOF

# Apps opened from Finder get a bare PATH and no shell profile, so bake in absolute paths.
cat > "$APP/Contents/MacOS/launcher" <<EOF
#!/bin/bash
export PATH="\$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:\$PATH"
export PYTHONPATH="$REPO"   # ponytail: macOS can re-hide the editable .pth (Py3.12 skips hidden .pth)
export OPENSKYDIVE_PYTHON="$REPO/.venv/bin/python"
export OPENSKYDIVE_PROVIDER="$PROVIDER"
export OPENSKYDIVE_CLAUDE_BIN="$CLAUDE_BIN"
mkdir -p "\$HOME/.openskydive"
cd "$REPO/desktop"
exec "$ELECTRON" . >>"\$HOME/.openskydive/app.log" 2>&1
EOF
chmod +x "$APP/Contents/MacOS/launcher"
codesign --force --sign - "$APP" >/dev/null 2>&1 || true

cat <<EOF

✅ Installed $APP (provider: $PROVIDER)

  Open:   Spotlight (⌘ Space) → "OpenSkydive"
  First run: allow Screen Recording + Accessibility for "Electron"
             (System Settings → Privacy & Security), then reopen the app.
  Keys:   ⌘/Ctrl+Shift+Space type · Ctrl+Shift+V voice · Esc Esc stop
  Quit:   menu-bar tray icon → Quit (the background daemon stops too)
  Logs:   ~/.openskydive/app.log
  Update: re-run this installer
EOF
