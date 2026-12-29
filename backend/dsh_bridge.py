"""Private, newline-delimited IPC with the DSH plugin that owns this process."""
from __future__ import annotations

import asyncio
import json
import os
import sys
import threading
import time
import uuid
from contextvars import ContextVar
from typing import Any

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse


class HostUnavailable(RuntimeError):
    pass


_session: ContextVar[str] = ContextVar("dsh_session", default="")
course_progress: ContextVar[dict[str, Any] | None] = ContextVar("course_progress", default=None)


class HostBridge:
    def __init__(self) -> None:
        self.tickets: set[str] = set()
        self.pending: dict[str, asyncio.Future] = {}
        self.progress: dict[str, dict[str, Any]] = {}
        self.output = sys.stdout.buffer

    def write(self, message: dict[str, Any]) -> None:
        self.output.write((json.dumps(message, ensure_ascii=False) + "\n").encode("utf-8"))
        self.output.flush()

    def receive(self, message: dict[str, Any]) -> None:
        if message.get("type") == "bind":
            self.tickets.add(message["ticket"])
            self.write({"type": "bound", "id": message["id"]})
        elif message.get("type") == "progress":
            progress = self.progress.get(message["id"])
            if progress is not None:
                progress["chars"] = message["chars"]
        elif message.get("type") == "result":
            future = self.pending.get(message["id"])
            if future and not future.done():
                future.set_result(message)

    def listen(self) -> None:
        loop = asyncio.get_running_loop()

        def reader() -> None:
            # Parent exit closes stdin, including after a Desktop crash.
            for line in sys.stdin.buffer:
                try:
                    loop.call_soon_threadsafe(self.receive, json.loads(line))
                except (ValueError, RuntimeError):
                    break
            os._exit(0)

        threading.Thread(target=reader, daemon=True, name="kb-dsh-input").start()

    async def complete(self, bot_id: str, system: str, prompt: str) -> dict[str, Any]:
        ticket = _session.get()
        if ticket not in self.tickets:
            raise HostUnavailable("DSH 会话已关闭，请重新打开工作台。")
        job = uuid.uuid4().hex
        future = asyncio.get_running_loop().create_future()
        self.pending[job] = future
        progress = course_progress.get()
        if progress is not None:
            self.progress[job] = progress
        start = time.monotonic()
        try:
            self.write({"type": "complete", "id": job, "ticket": ticket,
                        "bot": bot_id, "system": system, "prompt": prompt, "course": progress is not None})
            result = await asyncio.wait_for(future, timeout=365 if progress is not None else 180)
        except (TimeoutError, BrokenPipeError) as exc:
            raise HostUnavailable("DSH 模型调用超时或连接已断开。") from exc
        finally:
            self.pending.pop(job, None)
            self.progress.pop(job, None)
        if result.get("timeout"):
            raise HostUnavailable("DSH 模型生成超时，原有内容未替换。请稍后重试或切换会话模型。")
        if not result.get("content"):
            raise HostUnavailable("DSH 未返回可用结果，请检查当前会话的模型或稍后重试。")
        return {"content": result["content"], "provider": "live", "provider_id": "dsh",
                "model": result["model"], "tier": "host",
                "metrics": {"calls": 1, "in_tokens": result.get("tokens", 0), "cached_tokens": 0,
                            "tool_ms": round((time.monotonic() - start) * 1000)}}

    def install(self, app: FastAPI) -> None:
        @app.exception_handler(HostUnavailable)
        async def unavailable(_request: Request, exc: HostUnavailable):
            return JSONResponse({"detail": str(exc)}, status_code=503)

        @app.middleware("http")
        async def authorize(request: Request, call_next):
            path = request.url.path
            if path == "/api/health":
                return await call_next(request)
            if path in {"/", "/index.html"} and request.query_params.get("dsh") != "1":
                from fastapi.responses import HTMLResponse
                return HTMLResponse(
                    '<!doctype html><html lang="zh"><meta charset="utf-8"><title>KB Loom</title>'
                    '<main style="max-width:34em;margin:15vh auto;font:16px/1.7 system-ui">'
                    '<h1>KB Loom</h1><p>请在 DeepSeek Harness 的右侧栏点击「＋」，选择 KB Loom。'
                    '工作台会使用当前对话的模型和历史记录。</p></main></html>',
                    headers={"Cache-Control": "no-store"},
                )
            if not path.startswith("/api/"):
                response = await call_next(request)
                response.headers["Referrer-Policy"] = "no-referrer"
                response.headers["Cache-Control"] = "no-store"
                return response
            ticket = request.headers.get("X-KB-Session", "")
            if ticket not in self.tickets:
                return JSONResponse({"detail": "请从 DSH 会话重新打开 KB Loom"}, status_code=401)
            if path.startswith(("/api/providers", "/api/vault/switch")):
                return JSONResponse({"detail": "请在 DSH 插件设置中修改配置"}, status_code=403)
            # create_task inherits the request context, so parallel runs cannot
            # switch model when the foreground tab changes.
            token = _session.set(ticket)
            try:
                return await call_next(request)
            finally:
                _session.reset(token)


host = HostBridge() if os.environ.get("KB_DSH_CHILD") == "1" else None
