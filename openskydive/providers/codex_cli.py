"""Codex CLI provider: plan with a logged-in ChatGPT subscription instead of an API key.

Runs ``codex exec`` per step in a read-only sandbox with the screenshot(s) attached via ``-i``.
Usage counts against the ChatGPT plan's Codex allowance. Codex adds its own ~20k-token system
prompt per call (mostly cached after the first step), so steps cost more than the Claude route.
"""

from __future__ import annotations

import asyncio
import json
import os
import shutil
import tempfile
from pathlib import Path
from typing import AsyncIterator

from .base import PlanContext, Provider, ProviderError, Usage, _to_int, build_history_text, build_system_prompt, prepare_screen_jpeg

_GUARD = "You are only a planner. Never run shell commands or edit files; reply with the JSON plan only."


class CodexProvider(Provider):
    name = "codex"

    def __init__(self, *, model: str = "", binary: str = "", timeout: float = 180.0) -> None:
        super().__init__()
        self.model = model
        self.binary = binary or os.environ.get("OPENSKYDIVE_CODEX_BIN", "") or "codex"
        self.timeout = timeout

    async def _run(self, prompt: str, images: list) -> AsyncIterator[str]:
        path = shutil.which(self.binary)
        if not path:
            raise ProviderError(f"Codex CLI '{self.binary}' not found.",
                                hint="npm install -g @openai/codex, then `codex login` with your ChatGPT account.")
        env = dict(os.environ)
        env.pop("OPENAI_API_KEY", None)  # ponytail: keep billing on the ChatGPT login, not a stray key
        with tempfile.TemporaryDirectory(prefix="osd-codex-") as tmp:
            argv = [path, "exec", "--json", "--skip-git-repo-check", "--ephemeral",
                    "--ignore-user-config", "--ignore-rules", "-s", "read-only", "-C", tmp]
            if self.model:
                argv += ["-m", self.model]
            for i, image in enumerate(images):
                file = Path(tmp) / f"screen{i}.jpg"
                file.write_bytes(prepare_screen_jpeg(image))
                argv += ["-i", str(file)]
            argv.append("-")
            proc = await asyncio.create_subprocess_exec(
                *argv, stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE, cwd=tmp, env=env, limit=16 * 1024 * 1024,
            )
            try:
                out, err = await asyncio.wait_for(proc.communicate(prompt.encode("utf-8")), self.timeout)
            except asyncio.TimeoutError as exc:
                proc.kill()
                await proc.wait()
                raise ProviderError(f"Codex timed out after {self.timeout:.0f}s.") from exc
        texts: list[str] = []
        failure = ""
        for line in out.decode("utf-8", "replace").splitlines():
            try:
                event = json.loads(line)
            except ValueError:
                continue
            etype = event.get("type")
            item = event.get("item") or {}
            if etype == "item.completed" and item.get("type") == "agent_message" and item.get("text"):
                texts.append(item["text"])
            elif etype == "turn.completed":
                usage = event.get("usage") or {}
                self.last_usage = Usage(_to_int(usage.get("input_tokens")), _to_int(usage.get("output_tokens")))
            elif etype in {"turn.failed", "error"}:
                failure = json.dumps(event.get("error") or event.get("message") or event, ensure_ascii=False)[:500]
        if not texts:
            detail = failure or err.decode("utf-8", "replace").strip()[-500:] or f"exit {proc.returncode}"
            raise ProviderError(f"Codex returned no answer: {detail}", hint="Run `codex login` with your ChatGPT account.")
        for text in texts:
            yield text

    async def stream_raw(self, ctx: PlanContext) -> AsyncIterator[str]:
        self.last_usage = Usage()
        images = ([ctx.prev_screen] if ctx.prev_screen is not None else []) + [ctx.screen]
        prompt = f"{build_system_prompt(ctx)}\n\n{_GUARD}\n\n{build_history_text(ctx)}"
        async for chunk in self._run(prompt, images):
            yield chunk

    async def complete_text(self, system: str, user: str, max_tokens: int = 256) -> str:
        return "".join([c async for c in self._run(f"{system}\n\n{_GUARD}\n\n{user}", [])])
