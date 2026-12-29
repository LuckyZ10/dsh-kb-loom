"""FastAPI lightweight backend for Karpathy KB Harness V0.1 (SSOT v1.5)."""

from __future__ import annotations

import io
from pathlib import Path
from typing import Any

from fastapi import FastAPI, File, Form, Header, HTTPException, Query, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, StreamingResponse
from pypdf import PdfWriter
from pypdf.generic import ContentStream, NameObject

from backend.config import APP_HOME, APP_VERSION, REPO_ROOT, AppConfig, get_config
from backend.course import CourseJobs, generate_course, get_course, get_course_lesson, update_course_progress
from backend.doctor import run_doctor
from backend.dsh_bridge import host
from backend.engine import HarnessEngine
from backend.models import (
    ArbitrateRequest,
    BotRoutesRequest,
    ChiefChatRequest,
    CourseProgressRequest,
    DeepReadRequest,
    FeedbackCreateRequest,
    FeedbackStatusRequest,
    GraphResponse,
    PinPositionsRequest,
    ProviderConnectRequest,
    ProviderSelectRequest,
    VaultSwitchRequest,
)
from backend.indexer import VaultIndexer
from backend.providers import connect_and_fetch_models, discover_providers
from backend.vault import VaultManager


def create_sample_pdf_bytes(title: str = "Prefix Cache Optimization in Multi-Bot Knowledge Harnesses") -> bytes:
    """Create a valid lightweight 2-page PDF in memory for zero-friction demo & E2E tests."""
    writer = PdfWriter()
    pages_text = [
        [
            title,
            "Author: A. Karpathy et al. (2026)",
            "Abstract: We study single-entry Chief orchestration with read-only Swarm reviewers.",
            "Key Finding: Keeping stable system prefixes raises cache hit rate from 22% to 78%.",
        ],
        [
            "Section 2: Controlled Swarm Fan-Out and FIFO Single-Writer Convergence",
            "Read-only workers run in parallel (max concurrency <= 3) with independent heartbeats.",
            "References:",
            "[1] DeepSeek Harness Architecture Specification, 2026.",
            "[2] Karpathy Knowledge Base Multi-Bot Workflow Patterns, 2026.",
        ],
    ]
    for lines in pages_text:
        page = writer.add_blank_page(width=612, height=792)
        ops = ["BT", "/F1 12 Tf", "50 740 Td", "18 TL"]
        for line in lines:
            safe = line.replace("(", "[").replace(")", "]")
            ops.append(f"({safe}) Tj T*")
        ops.append("ET")
        stream = ContentStream(None, writer)
        stream._data = "\n".join(ops).encode("latin-1", errors="replace")
        page[NameObject("/Contents")] = writer._add_object(stream)
        # Register minimal Type1 Helvetica font so pypdf extract_text works cleanly
        from pypdf.generic import DictionaryObject

        font_dict = DictionaryObject(
            {
                NameObject("/Type"): NameObject("/Font"),
                NameObject("/Subtype"): NameObject("/Type1"),
                NameObject("/BaseFont"): NameObject("/Helvetica"),
            }
        )
        font_ref = writer._add_object(font_dict)
        page[NameObject("/Resources")] = DictionaryObject(
            {NameObject("/Font"): DictionaryObject({NameObject("/F1"): font_ref})}
        )

    buf = io.BytesIO()
    writer.write(buf)
    return buf.getvalue()


def create_app(cfg: AppConfig | None = None, step_delay_s: float = 0.25) -> FastAPI:
    config = cfg or get_config()
    engine = HarnessEngine(cfg=config, step_delay_s=step_delay_s)

    app = FastAPI(title="Karpathy KB Harness", version=APP_VERSION)
    if host is not None:
        host.install(app)
    else:
        app.add_middleware(
            CORSMiddleware,
            allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
            allow_methods=["*"], allow_headers=["*"],
        )
    app.state.engine = engine
    app.state.config = config

    @app.get("/api/health")
    async def health() -> dict[str, Any]:
        if host is not None:
            return {"ok": True, "service": "kb-loom", "version": APP_VERSION,
                    "mode": "dsh", "active_provider_id": "dsh", "configured_mode": "dsh"}
        live_ready = config.active_provider_id != "mock" and config.has_live_credentials()
        return {
            "ok": True,
            "service": "kb-loom",
            "version": APP_VERSION,
            "vault_path": str(config.vault_path),
            "mode": "live" if live_ready else "mock",
            "active_provider_id": config.active_provider_id,
            "configured_mode": config.mode,
            "has_live_credentials": config.has_live_credentials(),
        }

    @app.get("/api/providers")
    async def get_providers(probe: bool = Query(default=True)) -> dict[str, Any]:
        return await discover_providers(config, probe_network=probe)

    def _sync_team_models() -> None:
        for bid, entry in engine._team_state.items():
            route = config.route_for(bid)
            entry["model"] = f"{route.provider_id}/{route.model}"

    @app.post("/api/providers/connect")
    async def connect_provider(req: ProviderConnectRequest) -> dict[str, Any]:
        try:
            res = await connect_and_fetch_models(
                cfg=config,
                provider_id=req.provider_id,
                api_key=req.api_key,
                base_url=req.base_url,
            )
            restored = config.restore_saved_routes_for(req.provider_id)
            if restored:
                _sync_team_models()
                res["restored_routes"] = restored
            return res
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @app.delete("/api/providers/{provider_id}")
    async def disconnect_provider(provider_id: str) -> dict[str, Any]:
        config.remove_runtime_connection(provider_id)
        _sync_team_models()
        return {"ok": True, "provider_id": provider_id}

    @app.post("/api/providers/select")
    async def select_provider(req: ProviderSelectRequest) -> dict[str, Any]:
        try:
            applied = config.apply_provider_selection(
                provider_id=req.provider_id,
                fast_model=req.fast_model,
                strong_model=req.strong_model,
                vision_model=req.vision_model,
            )
            _sync_team_models()
            return {"ok": True, **applied}
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @app.post("/api/providers/bot-routes")
    async def update_bot_routes(req: BotRoutesRequest) -> dict[str, Any]:
        try:
            applied = config.apply_bot_routes(req.routes)
            _sync_team_models()
            return {"ok": True, "mode": config.mode, "routes": applied}
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @app.get("/api/vault")
    async def get_vault_info() -> dict[str, Any]:
        root = config.vault_path.resolve()
        file_count = 0
        total_bytes = 0
        if root.is_dir():
            for p in root.rglob("*"):
                if p.is_file():
                    file_count += 1
                    try:
                        total_bytes += p.stat().st_size
                    except OSError:
                        pass
        return {
            "vault_path": str(root),
            "name": root.name or str(root),
            "exists": root.is_dir(),
            "file_count": file_count,
            "size_bytes": total_bytes,
            "relative_index": True,
        }

    @app.post("/api/vault/switch")
    async def switch_vault(req: VaultSwitchRequest) -> dict[str, Any]:
        import json as _json
        import shutil

        raw_target = req.target_path.strip()
        if not raw_target:
            raise HTTPException(status_code=400, detail="目标路径不能为空")
        dest = Path(raw_target).expanduser().resolve()
        src = config.vault_path.resolve()

        if dest == src:
            raise HTTPException(status_code=400, detail="目标路径与当前知识库相同")
        if any(part.lower() == ".git" for part in dest.parts):
            raise HTTPException(status_code=400, detail="禁止将知识库指向 .git 目录")
        if any(part.lower() == "raw" for part in dest.parts):
            raise HTTPException(status_code=400, detail="禁止将知识库指向 raw/ 只读子目录")

        copied_files = 0
        copied_bytes = 0
        if req.mode == "migrate":
            # Prevent recursive copy if dest is inside src
            try:
                dest.relative_to(src)
                raise HTTPException(status_code=400, detail="迁移目标不能位于当前知识库目录内部")
            except ValueError:
                pass
            if dest.exists() and any(dest.iterdir()):
                raise HTTPException(status_code=400, detail="迁移目标目录非空；请先新建或选择一个空目录（防止覆盖已有文件）")
            dest.mkdir(parents=True, exist_ok=True)
            src_files = [p for p in src.rglob("*") if p.is_file()]
            src_bytes = sum(p.stat().st_size for p in src_files)
            for sp in src_files:
                rel = sp.relative_to(src)
                dp = dest / rel
                dp.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(sp, dp)
                copied_files += 1
                copied_bytes += dp.stat().st_size
            if copied_files != len(src_files) or copied_bytes != src_bytes:
                raise HTTPException(status_code=500, detail=f"迁移校验不一致（源 {len(src_files)}/{src_bytes}B ≠ 目标 {copied_files}/{copied_bytes}B），已中止切换")
        else:
            dest.mkdir(parents=True, exist_ok=True)

        # Hot-swap VaultManager + VaultIndexer (SQLite uses pure relative paths -> instant!)
        config.vault_path = dest
        engine.vm = VaultManager(dest)
        engine.vm.init_vault()
        engine.indexer = VaultIndexer(dest)
        engine.indexer.ensure_schema()
        if config.mode != "mock":
            config.restore_saved_routes_for()
        _sync_team_models()

        # Persist user selection to kb-loom.config.json next to repo/exe root (only when using live default app)
        repo_cfg = APP_HOME / "kb-loom.config.json"
        if cfg is None:
            try:
                existing_cfg = _json.loads(repo_cfg.read_text(encoding="utf-8")) if repo_cfg.is_file() else {}
                existing_cfg["vault_path"] = str(dest)
                repo_cfg.write_text(_json.dumps(existing_cfg, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
            except Exception:
                pass

        return {
            "ok": True,
            "mode": req.mode,
            "old_vault_path": str(src),
            "vault_path": str(dest),
            "name": dest.name or str(dest),
            "copied_files": copied_files,
            "copied_bytes": copied_bytes,
            "backup_kept": req.mode == "migrate",
        }

    @app.get("/api/doctor")
    async def doctor_check() -> dict[str, Any]:
        return run_doctor(config, init_vault=True)

    @app.get("/api/graph", response_model=GraphResponse)
    async def get_graph(
        version: str | None = Query(default=None),
        diff_from: str | None = Query(default=None),
        domain: str | None = Query(default=None),
        include_raw: bool = Query(default=False),
        include_assets: bool = Query(default=False),
    ) -> GraphResponse:
        return engine.indexer.get_graph(
            version=version,
            diff_from=diff_from,
            domain=domain,
            include_raw=include_raw,
            include_assets=include_assets,
        )

    @app.get("/api/graph/pins")
    async def get_graph_pins() -> dict[str, dict[str, float]]:
        return engine.indexer.get_pinned_positions()

    @app.post("/api/graph/pins")
    async def save_graph_pins(req: PinPositionsRequest) -> dict[str, dict[str, float]]:
        return engine.indexer.save_pinned_positions(req.positions)

    @app.post("/api/index/rebuild")
    async def rebuild_index(full: bool = Query(default=False)) -> dict[str, Any]:
        counts = engine.indexer.rebuild(full=full, save_snapshot=False)
        return {"ok": True, "counts": counts}

    @app.get("/api/search")
    async def search_fts(q: str = Query(min_length=1), domain: str | None = Query(default=None)) -> dict[str, Any]:
        return {"query": q, "domain": domain or "all", "hits": engine.indexer.search_fts(q, domain=domain)}

    @app.get("/api/notes/content")
    async def read_note_content(id: str = Query(min_length=1)) -> dict[str, Any]:
        try:
            target = engine.vm.resolve_inside(id)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        if not target.is_file():
            raise HTTPException(status_code=404, detail=f"Not found: {id}")
        if target.suffix.lower() in {".png", ".jpg", ".jpeg", ".webp", ".gif"}:
            return {"id": id, "kind": "image", "url": f"/api/assets/file?id={id}"}
        if target.suffix.lower() == ".pdf":
            return {"id": id, "kind": "pdf", "size_bytes": target.stat().st_size, "content": f"PDF 原始文件（硬只读锁定）：{id}"}
        grounding = engine.indexer.get_note_grounding(id)
        return {
            "id": id,
            "kind": "markdown",
            "content": target.read_text(encoding="utf-8", errors="replace"),
            **grounding,
        }

    @app.get("/api/assets/file")
    async def serve_asset_file(id: str = Query(min_length=1)) -> FileResponse:
        try:
            target = engine.vm.resolve_inside(id)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        if not target.is_file():
            raise HTTPException(status_code=404, detail=f"Asset not found: {id}")
        return FileResponse(target)

    @app.get("/api/views/{topic}")
    async def get_topic_view(topic: str) -> dict[str, Any]:
        return engine.indexer.get_topic_view(topic)

    @app.get("/api/library")
    async def get_library(
        domain: str | None = Query(default=None),
        status: str | None = Query(default=None),
        kind: str | None = Query(default=None),
        q: str | None = Query(default=None),
    ) -> dict[str, Any]:
        return engine.indexer.list_library_items(domain=domain, status=status, kind=kind, q=q)

    @app.post("/api/library/{slug}/supplements")
    async def upload_supplement(slug: str, file: UploadFile = File(...)) -> dict[str, Any]:
        content = await file.read()
        if not content:
            raise HTTPException(status_code=400, detail="Empty supplement file")
        try:
            info = engine.vm.add_supplement(slug=slug, filename=file.filename or "supplement.txt", content=content)
            return {"ok": True, **info}
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        except FileNotFoundError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc

    @app.post("/api/library/{slug}/reingest")
    async def reingest_library_item(slug: str) -> dict[str, Any]:
        inv = engine.indexer.list_library_items()
        item = next((it for it in inv["items"] if it["slug"] == slug), None)
        if item is None:
            raise HTTPException(status_code=404, detail=f"Library item not found: {slug}")
        run_id = engine.start_fast_ingest(
            slug=slug,
            raw_rel_path=str(item["raw_rel_path"]),
            source_kind=str(item["kind"]),
            duplicate=True,
        )
        return {"ok": True, "run_id": run_id, "pipeline": "fast_ingest", "slug": slug}

    # --- v0.2.0: paper-tutor per-paper course endpoints (zero new Bot, zero new DB table) ---
    course_jobs = CourseJobs(engine)

    @app.get("/api/library/{slug}/course/status")
    async def course_status(slug: str) -> dict[str, Any]:
        try:
            return course_jobs.status(slug)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @app.get("/api/library/{slug}/course")
    async def api_get_course(slug: str) -> dict[str, Any]:
        try:
            return get_course(engine, slug)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        except FileNotFoundError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc

    @app.post("/api/library/{slug}/course/generate")
    async def api_generate_course(slug: str, background: bool = False) -> dict[str, Any]:
        try:
            if host is not None:
                return await course_jobs.start(slug, background)
            return await generate_course(engine, slug)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        except FileNotFoundError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc

    @app.get("/api/library/{slug}/course/lessons/{lesson_id}")
    async def api_get_course_lesson(slug: str, lesson_id: str) -> dict[str, Any]:
        try:
            return get_course_lesson(engine, slug, lesson_id)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        except FileNotFoundError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc

    @app.post("/api/library/{slug}/course/progress")
    async def api_update_course_progress(slug: str, req: CourseProgressRequest) -> dict[str, Any]:
        try:
            prog = update_course_progress(engine, slug, req.lesson_id, req.completed)
            return {"ok": True, "slug": slug, "progress": prog}
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        except FileNotFoundError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc

    @app.post("/api/ingest")
    async def ingest_file(
        file: UploadFile = File(...),
        year: int | None = Form(default=None),
        first_author: str | None = Form(default=None),
    ) -> dict[str, Any]:
        content = await file.read()
        if not content:
            raise HTTPException(status_code=400, detail="Empty file uploaded")
        info = engine.vm.ingest_raw_file(
            filename=file.filename or "uploaded_doc.pdf",
            content=content,
            year=year,
            first_author=first_author,
        )
        run_id = engine.start_fast_ingest(
            slug=str(info["slug"]),
            raw_rel_path=str(info["rel_path"]),
            source_kind=str(info["source_kind"]),
            duplicate=bool(info["duplicate"]),
        )
        return {"run_id": run_id, "pipeline": "fast_ingest", **info}

    @app.post("/api/demo/ingest-sample")
    async def ingest_demo_sample(
        title: str = Query(default="Prefix Cache Optimization in Multi-Bot Knowledge Harnesses"),
    ) -> dict[str, Any]:
        """One-click demo PDF upload so users can test fast_ingest -> deep_read -> lint immediately."""
        pdf_bytes = create_sample_pdf_bytes(title=title)
        info = engine.vm.ingest_raw_file(
            filename="2026_prefix_cache_harness.pdf",
            content=pdf_bytes,
            year=2026,
            first_author="karpathy",
        )
        run_id = engine.start_fast_ingest(
            slug=str(info["slug"]),
            raw_rel_path=str(info["rel_path"]),
            source_kind="paper",
            duplicate=bool(info["duplicate"]),
        )
        return {"run_id": run_id, "pipeline": "fast_ingest", **info}

    @app.post("/api/deep-read")
    async def start_deep_read(req: DeepReadRequest) -> dict[str, Any]:
        run_id = engine.start_deep_read(
            slug=req.slug,
            extra_focus=req.extra_focus,
            custom_reviewers=req.custom_reviewers,
            max_tokens_budget=req.max_tokens_budget,
        )
        return {"run_id": run_id, "pipeline": "deep_read", "slug": req.slug}

    @app.post("/api/lint")
    async def start_lint(force_demo_conflict: bool = Query(default=False)) -> dict[str, Any]:
        run_id = engine.start_lint(force_demo_conflict=force_demo_conflict)
        return {"run_id": run_id, "pipeline": "lint"}

    @app.get("/api/runs")
    async def list_runs() -> dict[str, Any]:
        return {"runs": engine.list_active_and_recent_runs(), "generating_courses": len(course_jobs.running)}

    @app.get("/api/runs/{run_id}")
    async def get_run(run_id: str) -> dict[str, Any]:
        return engine.get_run_status(run_id)

    @app.get("/api/runs/{run_id}/events")
    async def get_run_events(run_id: str, after_seq: int = Query(default=0)) -> dict[str, Any]:
        events = engine.read_events(run_id, after_seq=after_seq)
        return {"run_id": run_id, "count": len(events), "events": [e.model_dump() for e in events]}

    @app.get("/api/runs/{run_id}/stream")
    async def stream_run(
        run_id: str,
        last_event_id: str | None = Header(default=None, alias="Last-Event-ID"),
        after_seq: int = Query(default=0),
    ) -> StreamingResponse:
        start_seq = after_seq
        if last_event_id and last_event_id.isdigit():
            start_seq = max(start_seq, int(last_event_id))

        async def event_gen():
            async for ev in engine.stream_events(run_id, last_event_id=start_seq):
                yield f"id: {ev.seq}\nevent: {ev.type}\ndata: {ev.model_dump_json()}\n\n"

        return StreamingResponse(
            event_gen(),
            media_type="text/event-stream",
            headers={"Cache-Control": "no-cache", "Connection": "keep-alive"},
        )

    @app.post("/api/runs/{run_id}/arbitrate")
    async def arbitrate_run(run_id: str, req: ArbitrateRequest) -> dict[str, Any]:
        try:
            return await engine.submit_arbitration(run_id, req)
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc

    @app.post("/api/runs/{run_id}/resume")
    async def resume_run(run_id: str) -> dict[str, Any]:
        try:
            return engine.resume_run(run_id)
        except FileNotFoundError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc

    @app.get("/api/team")
    async def get_team() -> dict[str, Any]:
        return {"bots": engine.get_team_status()}

    @app.get("/api/feedback")
    async def list_feedback(status: str | None = Query(default=None), slug: str | None = Query(default=None)) -> dict[str, Any]:
        items = engine.vm.list_feedback(status=status, slug=slug)
        return {"count": len(items), "open_count": sum(1 for i in items if i.get("status") == "open"), "items": items}

    @app.post("/api/feedback")
    async def create_feedback(req: FeedbackCreateRequest) -> dict[str, Any]:
        msg = req.message.strip()
        if not msg:
            raise HTTPException(status_code=400, detail="Feedback message cannot be empty")
        answer = ""
        provider_used = ""
        if req.issue_type == "question":
            ctx_excerpt = ""
            if req.slug:
                pkt_path = engine.vm.paper_data(req.slug, "work/rough_read_packet.json")
                if pkt_path.is_file():
                    try:
                        import json as _json

                        pkt = _json.loads(pkt_path.read_text(encoding="utf-8"))
                        ctx_excerpt = (
                            f"论文标题: {pkt.get('title_guess', req.slug)}\n"
                            f"摘要: {str(pkt.get('abstract_excerpt', ''))[:1200]}\n"
                            f"结论: {str(pkt.get('conclusion_excerpt', ''))[:800]}"
                        )
                    except Exception:
                        ctx_excerpt = ""
            if not ctx_excerpt and req.note_id:
                try:
                    np = engine.vm.resolve_inside(req.note_id)
                    if np.is_file():
                        ctx_excerpt = np.read_text(encoding="utf-8", errors="replace")[:1800]
                except Exception:
                    pass
            llm_out = await engine.router.complete(
                bot_id="chief",
                system_prompt="你是 Chief 知识库总管。请基于提供的论文摘要、选段和结论用简洁中文回答用户问题，引用原文证据，不编造。",
                user_prompt=f"{ctx_excerpt}\n\n用户划选片段:\n{req.quote}\n\n用户提问:\n{msg}",
                mock_response=(
                    f"（mock 模式，未接 LLM）已收到你对「{req.quote[:60] or req.slug or req.note_id}」的提问：「{msg}」，"
                    "并已记录进 `lessons/workflow/feedback_log.jsonl`。连接顶栏 LLM 后这里会直接基于全文给出精准中文解答。"
                ),
                estimated_in_tokens=1200,
            )
            answer = str(llm_out.get("content") or "")
            provider_used = str(llm_out.get("provider") or "mock")

        entry = engine.vm.append_feedback(
            slug=req.slug,
            note_id=req.note_id,
            issue_type=req.issue_type,
            quote=req.quote,
            message=msg,
            answer=answer,
            provider=provider_used,
        )
        return {"ok": True, "entry": entry}

    @app.patch("/api/feedback/{fb_id}")
    async def resolve_feedback(fb_id: str, req: FeedbackStatusRequest) -> dict[str, Any]:
        updated = engine.vm.update_feedback_status(fb_id, req.status)
        if updated is None:
            raise HTTPException(status_code=404, detail=f"Feedback not found: {fb_id}")
        return {"ok": True, "entry": updated}

    @app.post("/api/chief/chat")
    async def chief_chat(req: ChiefChatRequest) -> dict[str, Any]:
        msg = req.message.strip()
        lower = msg.lower()
        if lower.startswith("@chief"):
            clean_msg = msg[6:].strip() or msg
            entry = engine.vm.append_feedback(issue_type="other", message=clean_msg)
            return {
                "reply": f"已记录你的 `@chief` 反馈（`{entry['id']}`），落盘至 `lessons/workflow/feedback_log.jsonl` 与 `_meta/log.md`。",
                "feedback_id": entry["id"],
            }
        if "lint" in lower or "体检" in msg:
            run_id = engine.start_lint(force_demo_conflict=False)
            return {
                "reply": f"已派发 `Lint Bot` 启动知识库全量体检（`{run_id}`），可在顶部进度条展开实时管线观察进展。",
                "triggered_run_id": run_id,
                "pipeline": "lint",
            }
        hits = engine.indexer.search_fts(msg, limit=5)
        if hits:
            lines = [f"- `[wiki]` **{h['title']}** (`{h['doc_id']}`)：{h['snippet']}" for h in hits]
            return {
                "reply": "基于当前 Vault 的 FTS5 检索结果：\n" + "\n".join(lines),
                "hits": hits,
            }
        return {
            "reply": (
                f"收到指令：「{msg}」。当前测试 Vault 尚无直接匹配条目——你可以直接拖拽 PDF/Markdown 到此框触发 `fast_ingest`，"
                "或点击上方「一键导入示例 PDF」体验 `fast_ingest → deep_read → lint` 完整闭环。"
            ),
            "hits": [],
        }

    frontend_dist = REPO_ROOT / "frontend" / "dist"
    if (frontend_dist / "index.html").is_file():
        from fastapi.staticfiles import StaticFiles

        app.mount("/", StaticFiles(directory=str(frontend_dist), html=True), name="frontend")
    else:
        from fastapi.responses import HTMLResponse

        @app.get("/", response_class=HTMLResponse)
        async def frontend_not_built() -> HTMLResponse:
            return HTMLResponse(
                content=(
                    "<html><body style='font-family:sans-serif;padding:40px;line-height:1.6'>"
                    "<h2>dsh-kb-loom 后端已运行，但尚未构建前端页面（frontend/dist）</h2>"
                    "<p>请在仓库根目录运行 <code>.\\install.ps1</code>，或手动执行：</p>"
                    "<pre>cd frontend\nnpm install\nnpm run build</pre>"
                    "<p>API 健康检查：<a href='/api/health'>/api/health</a> · "
                    "图书馆接口：<a href='/api/library'>/api/library</a></p>"
                    "</body></html>"
                ),
                status_code=503,
            )

    return app


app = create_app()
