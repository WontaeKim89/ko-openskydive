import asyncio
import json
import os
import stat
import subprocess
import sys

import pytest
from PIL import Image

from openskydive.providers.base import PlanContext, ProviderError
from openskydive.providers.claude_code import ClaudeCodeProvider

# Fake `claude` CLI: records argv/env/stdin, then answers in stream-json like the real one.
FAKE = r'''#!PYTHON
import json, os, sys
msg = json.loads(sys.stdin.readline())
json.dump({"argv": sys.argv[1:], "has_key": "ANTHROPIC_API_KEY" in os.environ, "msg": msg}, open(os.environ["FAKE_LOG"], "w"))
if os.environ.get("FAKE_FAIL"):
    print(json.dumps({"type": "result", "is_error": True, "result": "Not logged in"}))
    sys.exit(1)
text = '{"thought": "open notes", "action": {"type": "done", "message": "ok"}}'
if os.environ.get("FAKE_ASK"):
    text = '{"thought": "unclear", "action": {"type": "ask", "text": "Which app?"}}'
print(json.dumps({"type": "system", "subtype": "init", "apiKeySource": "none"}))
print(json.dumps({"type": "assistant", "message": {"content": [{"type": "text", "text": text}]}}))
print(json.dumps({"type": "result", "is_error": False, "result": text,
                  "usage": {"input_tokens": 2, "cache_creation_input_tokens": 1000, "output_tokens": 7}}))
'''


@pytest.fixture
def fake_claude(tmp_path, monkeypatch):
    path = tmp_path / "claude"
    path.write_text(FAKE.replace("PYTHON", sys.executable))
    path.chmod(path.stat().st_mode | stat.S_IEXEC)
    log = tmp_path / "log.json"
    monkeypatch.setenv("FAKE_LOG", str(log))
    monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-should-not-leak")
    monkeypatch.setenv("OPENSKYDIVE_CLAUDE_BIN", str(path))
    return log


def make_ctx():
    img = Image.new("RGB", (64, 48), (10, 20, 30))
    return PlanContext(task="test task", step=1, screen=img, screen_size=(64, 48), prev_screen=img)


def test_plan_via_claude_cli(fake_claude):
    provider = ClaudeCodeProvider(model="haiku")
    plan = asyncio.run(provider.plan(make_ctx()))
    assert plan.action.type == "done"
    assert provider.last_usage.input_tokens == 1002 and provider.last_usage.output_tokens == 7

    log = json.loads(fake_claude.read_text())
    argv = log["argv"]
    assert argv[argv.index("--tools") + 1] == ""  # CLI must never act on its own
    assert argv[argv.index("--model") + 1] == "haiku"
    assert not log["has_key"]  # subscription login, not an API key
    kinds = [b["type"] for b in log["msg"]["message"]["content"]]
    assert kinds == ["image", "image", "text"]


def test_cli_error_raises(fake_claude, monkeypatch):
    monkeypatch.setenv("FAKE_FAIL", "1")
    with pytest.raises(ProviderError):
        asyncio.run(ClaudeCodeProvider().complete_text("sys", "hi"))


def test_headless_run_stops_on_ask(fake_claude, tmp_path, monkeypatch):
    monkeypatch.setenv("FAKE_ASK", "1")
    monkeypatch.setenv("OPENSKYDIVE_HOME", str(tmp_path / "home"))
    proc = subprocess.run(
        [sys.executable, "-m", "openskydive", "run", "do something", "--demo", "--yes", "--provider", "claude-code"],
        capture_output=True, text=True, timeout=60,  # used to hang forever waiting for a reply
    )
    assert "Which app?" in proc.stdout
    assert "stopped" in proc.stdout and proc.returncode == 1
