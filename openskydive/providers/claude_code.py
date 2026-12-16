"""Claude Code CLI provider: plan with a logged-in Claude subscription instead of an API key.

Runs ``claude -p`` (non-interactive) per step and feeds the screenshot as a
stream-json image block. Usage is billed by Anthropic to the account's Claude
Code / Agent SDK allowance, not to an API key.
"""

from __future__ import annotations

import asyncio
import base64
import json
import os
import shutil
import tempfile
from typing import AsyncIterator

from .base import PlanContext, Provider, ProviderError, Usage, _to_int, build_history_text, build_system_prompt, prepare_screen_jpeg


def _image_block(image) -> dict:
    data = base64.b64encode(prepare_screen_jpeg(image)).decode("ascii")
    return {"type": "image", "source": {"type": "base64", "media_type": "image/jpeg", "data": data}}


class ClaudeCodeProvider(Provider):
    name = "claude-code"

    def __init__(self, *, model: str = "sonnet", binary: str = "", timeout: float = 120.0) -> None:
        super().__init__()
        self.model = model or "sonnet"
        self.binary = binary or os.environ.get("OPENSKYDIVE_CLAUDE_BIN", "") or "claude"
        self.timeout = timeout

    def _argv(self, system: str) -> list[str]:
        path = shutil.which(self.binary)
        if not path:
            raise ProviderError(
                f"Claude Code CLI '{self.binary}' not found.",
                hint="Install Claude Code and run `claude` once to log in, or set OPENSKYDIVE_CLAUDE_BIN.",
            )
        return [
            path, "-p",
            "--input-format", "stream-json",
            "--output-format", "stream-json", "--verbose",
            "--model", self.model,
            "--system-prompt", system,
            "--tools", "",  # planner only: the agent executes actions, never the CLI
            "--setting-sources", "",
            "--strict-mcp-config",
            "--no-session-persistence",
        ]

    async def _run(self, system: str, content: list[dict]) -> AsyncIterator[str]:
        env = dict(os.environ)
        # ponytail: a stray API key would silently switch billing away from the subscription
        env.pop("ANTHROPIC_API_KEY", None)
        proc = await asyncio.create_subprocess_exec(
            *self._argv(system),
            stdin=asyncio.subprocess.PIPE,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
            cwd=tempfile.gettempdir(),  # keep project CLAUDE.md files out of the prompt
            env=env,
            limit=16 * 1024 * 1024,
        )
        message = {"type": "user", "message": {"role": "user", "content": content}}
        try:
            proc.stdin.write((json.dumps(message) + "\n").encode("utf-8"))
            await proc.stdin.drain()
            proc.stdin.close()
            result = None
            loop = asyncio.get_running_loop()
            deadline = loop.time() + self.timeout
            while line := await asyncio.wait_for(proc.stdout.readline(), max(0.1, deadline - loop.time())):
                try:
                    event = json.loads(line)
                except ValueError:
                    continue
                if event.get("type") == "assistant":
                    for block in (event.get("message") or {}).get("content") or []:
                        if block.get("type") == "text" and block.get("text"):
                            yield block["text"]
                elif event.get("type") == "result":
                    result = event
            await proc.wait()
        except asyncio.TimeoutError as exc:
            raise ProviderError(f"Claude Code timed out after {self.timeout:.0f}s.") from exc
        finally:
            if proc.returncode is None:
                proc.kill()
                await proc.wait()
        if result is None:
            err = (await proc.stderr.read()).decode("utf-8", "replace").strip()
            raise ProviderError(f"Claude Code exited without a result: {err[-500:] or proc.returncode}",
                                hint="Run `claude` once in a terminal to log in.")
        usage = result.get("usage") or {}
        self.last_usage = Usage(
            _to_int(usage.get("input_tokens")) + _to_int(usage.get("cache_creation_input_tokens")) + _to_int(usage.get("cache_read_input_tokens")),
            _to_int(usage.get("output_tokens")),
        )
        if result.get("is_error"):
            raise ProviderError(f"Claude Code error: {result.get('result') or result.get('subtype')}")

    async def stream_raw(self, ctx: PlanContext) -> AsyncIterator[str]:
        self.last_usage = Usage()
        content: list[dict] = []
        if ctx.prev_screen is not None:
            content.append(_image_block(ctx.prev_screen))
        content.append(_image_block(ctx.screen))
        content.append({"type": "text", "text": build_history_text(ctx)})
        async for chunk in self._run(build_system_prompt(ctx), content):
            yield chunk

    async def complete_text(self, system: str, user: str, max_tokens: int = 256) -> str:
        return "".join([c async for c in self._run(system, [{"type": "text", "text": user}])])
