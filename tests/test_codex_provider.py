import asyncio
import json
import stat
import sys

import pytest
from PIL import Image

from openskydive.providers.base import PlanContext, ProviderError
from openskydive.providers.codex_cli import CodexProvider

# Fake `codex` CLI: records argv/env/stdin, then answers with `codex exec --json` events.
FAKE = r'''#!PYTHON
import json, os, sys
prompt = sys.stdin.read()
json.dump({"argv": sys.argv[1:], "has_key": "OPENAI_API_KEY" in os.environ, "prompt": prompt},
          open(os.environ["FAKE_LOG"], "w"))
if os.environ.get("FAKE_FAIL"):
    print(json.dumps({"type": "turn.failed", "error": {"message": "Not logged in"}}))
    sys.exit(1)
text = '{"thought": "done", "action": {"type": "done", "message": "ok"}}'
print(json.dumps({"type": "item.completed", "item": {"type": "error", "message": "config warning"}}))
print(json.dumps({"type": "item.completed", "item": {"type": "agent_message", "text": text}}))
print(json.dumps({"type": "turn.completed", "usage": {"input_tokens": 23000, "output_tokens": 9}}))
'''


@pytest.fixture
def fake_codex(tmp_path, monkeypatch):
    path = tmp_path / "codex"
    path.write_text(FAKE.replace("PYTHON", sys.executable))
    path.chmod(path.stat().st_mode | stat.S_IEXEC)
    log = tmp_path / "log.json"
    monkeypatch.setenv("FAKE_LOG", str(log))
    monkeypatch.setenv("OPENAI_API_KEY", "sk-should-not-leak")
    monkeypatch.setenv("OPENSKYDIVE_CODEX_BIN", str(path))
    return log


def test_plan_via_codex_cli(fake_codex):
    img = Image.new("RGB", (64, 48), (10, 20, 30))
    ctx = PlanContext(task="t", step=1, screen=img, screen_size=(64, 48), prev_screen=img)
    provider = CodexProvider(model="gpt-test")
    plan = asyncio.run(provider.plan(ctx))
    assert plan.action.type == "done"
    assert provider.last_usage.input_tokens == 23000

    log = json.loads(fake_codex.read_text())
    argv = log["argv"]
    assert argv[:2] == ["exec", "--json"]
    assert argv[argv.index("-s") + 1] == "read-only"  # planner must never get write access
    assert argv[argv.index("-m") + 1] == "gpt-test"
    assert argv.count("-i") == 2  # previous + current screen
    assert not log["has_key"]  # ChatGPT login, not an API key
    assert "Never run shell commands" in log["prompt"]


def test_codex_failure_raises(fake_codex, monkeypatch):
    monkeypatch.setenv("FAKE_FAIL", "1")
    with pytest.raises(ProviderError, match="Not logged in"):
        asyncio.run(CodexProvider().complete_text("sys", "hi"))
