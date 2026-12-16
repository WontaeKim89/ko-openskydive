"""Subscription logins (Claude Pro/Max via Claude Code, ChatGPT Plus/Pro via Codex CLI).

Both CLIs keep their own credentials; OpenSkydive only checks status and opens their login flow.
"""

from __future__ import annotations

import asyncio
import json
import os
import shlex
import shutil
import sys

# provider name -> (CLI binary env override, default binary, status argv, login argv, install hint)
CLIS = {
    "claude-code": ("OPENSKYDIVE_CLAUDE_BIN", "claude", ["auth", "status"], ["auth", "login"],
                    "npm install -g @anthropic-ai/claude-code"),
    "codex": ("OPENSKYDIVE_CODEX_BIN", "codex", ["login", "status"], ["login"],
              "npm install -g @openai/codex"),
}


def cli_path(provider: str) -> str:
    env, default, *_ = CLIS[provider]
    return shutil.which(os.environ.get(env, "") or default) or ""


async def status(provider: str) -> dict:
    path = cli_path(provider)
    install_hint = CLIS[provider][4]
    if not path:
        return {"installed": False, "logged_in": False, "detail": f"CLI 미설치 — {install_hint}"}
    try:
        proc = await asyncio.create_subprocess_exec(
            path, *CLIS[provider][2],
            stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.STDOUT,
        )
        out, _ = await asyncio.wait_for(proc.communicate(), 15)
    except (OSError, asyncio.TimeoutError) as exc:
        return {"installed": True, "logged_in": False, "detail": f"상태 확인 실패: {exc}"}
    text = out.decode("utf-8", "replace").strip()
    if provider == "claude-code":
        try:
            data = json.loads(text)
        except ValueError:
            data = {}
        ok = bool(data.get("loggedIn"))
        detail = f"{data.get('authMethod', '')} 로그인됨".strip() if ok else "로그인 필요"
        if ok and data.get("authMethod") not in (None, "claude.ai"):
            detail += " (구독이 아닌 API 과금일 수 있음)"
    else:
        ok = proc.returncode == 0 and text.lower().startswith("logged in")
        detail = text.splitlines()[-1] if text else ("로그인됨" if ok else "로그인 필요")
    return {"installed": True, "logged_in": ok, "detail": detail}


def open_login(provider: str) -> dict:
    """Open a Terminal window running the CLI's interactive login (browser OAuth)."""
    path = cli_path(provider)
    if not path:
        return {"ok": False, "error": f"CLI 미설치 — {CLIS[provider][4]}"}
    cmd = shlex.join([path, *CLIS[provider][3]])
    if sys.platform != "darwin":
        return {"ok": False, "error": f"터미널에서 직접 실행하세요: {cmd}"}
    script = f'tell application "Terminal" to activate\ntell application "Terminal" to do script "{cmd}"'
    rc = os.spawnlp(os.P_WAIT, "osascript", "osascript", "-e", script)
    return {"ok": rc == 0, "command": cmd} if rc == 0 else {"ok": False, "error": f"터미널 실행 실패: {cmd}"}
