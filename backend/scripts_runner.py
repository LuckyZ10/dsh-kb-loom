"""Adapter running the 8 REAL deterministic scripts inside skills/<name>/scripts/ with hot-swap override."""

from __future__ import annotations

import asyncio
import json
import os
import subprocess
import sys
import time
from pathlib import Path
from typing import Any

from backend.config import SKILLS_DIR

# Single Source of Truth mapping: script name -> owning skill directory (zero orphan root scripts/)
SCRIPT_SKILL_MAP: dict[str, str] = {
    "analyze_pdf.py": "kb-pdf-ingest",
    "extract_figures_v2.py": "kb-pdf-ingest",
    "verify_figures.py": "kb-pdf-ingest",
    "extract_references.py": "kb-pdf-ingest",
    "verify_article.py": "kb-pdf-ingest",
    "scan_unicode.py": "kb-pdf-ingest",
    "slug.py": "kb-pdf-ingest",
    "auto_margin.py": "kb-diagram-cropper",
    "snug_crop.py": "kb-diagram-cropper",
    "grid_cropper.py": "kb-diagram-cropper",
    "lint_wiki.py": "kb-wiki-lint",
    "check_evolution.py": "ssot-lesson-distill",
    "sanitize_check.py": "ssot-lesson-distill",
    "evolution_io.py": "ssot-lesson-distill",
}

DEFAULT_SCRIPTS = [
    "analyze_pdf.py",
    "extract_figures_v2.py",
    "verify_figures.py",
    "extract_references.py",
    "verify_article.py",
    "scan_unicode.py",
    "lint_wiki.py",
    "check_evolution.py",
]


def resolve_script_path(script_name: str, custom_dir: Path | None = None) -> tuple[Path | None, str]:
    """Resolve script precedence: custom_dir / KB_CUSTOM_SCRIPTS_DIR -> skills/<owner>/scripts/<name>."""
    env_dir = os.environ.get("KB_CUSTOM_SCRIPTS_DIR")
    candidates: list[tuple[Path, str]] = []
    if custom_dir is not None:
        candidates.append((Path(custom_dir) / script_name, "custom"))
    if env_dir:
        candidates.append((Path(env_dir) / script_name, "custom"))
    owner = SCRIPT_SKILL_MAP.get(script_name)
    if owner:
        candidates.append((SKILLS_DIR / owner / "scripts" / script_name, "skill"))
    else:
        for d in sorted(SKILLS_DIR.glob("*/scripts")):
            candidates.append((d / script_name, "skill"))

    for path, tier in candidates:
        if path.is_file():
            return path, tier
    return None, "missing"


def list_script_sources(script_names: list[str] | None = None, custom_dir: Path | None = None) -> dict[str, dict[str, str]]:
    """Report resolved path and source tier (custom vs skill vs missing) for doctor/diagnostics."""
    out: dict[str, dict[str, str]] = {}
    for name in (script_names or DEFAULT_SCRIPTS):
        path, tier = resolve_script_path(name, custom_dir=custom_dir)
        out[name] = {"tier": tier, "path": str(path) if path else ""}
    return out


async def run_hard_script(
    script_name: str,
    args: list[str],
    timeout_s: float = 30.0,
    custom_dir: Path | None = None,
) -> dict[str, Any]:
    """Run a script as an isolated subprocess and normalize its output contract."""
    script_path, tier = resolve_script_path(script_name, custom_dir=custom_dir)
    if script_path is None:
        return {
            "ok": False,
            "script": script_name,
            "source_tier": "missing",
            "error": f"Script not found in custom/ or skills/*/scripts/: {script_name}",
            "errors": [f"missing script: {script_name}"],
            "exit_code": -2,
            "tool_ms": 0,
        }

    t0 = time.perf_counter()
    cmd = (
        [sys.executable, "--run-script", str(script_path), *args]
        if getattr(sys, "frozen", False)
        else [sys.executable, str(script_path), *args]
    )
    proc = await asyncio.create_subprocess_exec(
        *cmd,
        stdin=asyncio.subprocess.DEVNULL,
        creationflags=subprocess.CREATE_NO_WINDOW if sys.platform == "win32" else 0,
        env={k: v for k, v in os.environ.items() if k != "KB_DSH_CHILD"},
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
    )
    try:
        stdout_b, stderr_b = await asyncio.wait_for(proc.communicate(), timeout=timeout_s)
    except asyncio.TimeoutError:
        proc.kill()
        await proc.communicate()
        return {
            "ok": False,
            "script": script_name,
            "source_tier": tier,
            "error": f"Script {script_name} timed out after {timeout_s}s",
            "errors": [f"timeout>{timeout_s}s"],
            "tool_ms": int((time.perf_counter() - t0) * 1000),
            "exit_code": -1,
        }

    tool_ms = int((time.perf_counter() - t0) * 1000)
    stdout = stdout_b.decode("utf-8", errors="replace").strip()
    stderr = stderr_b.decode("utf-8", errors="replace").strip()

    data: dict[str, Any]
    if stdout:
        try:
            parsed = json.loads(stdout)
            data = parsed if isinstance(parsed, dict) else {"ok": proc.returncode == 0, "result": parsed}
        except json.JSONDecodeError:
            data = {"ok": proc.returncode == 0, "raw_stdout": stdout[:4000]}
    else:
        data = {"ok": proc.returncode == 0}

    data.setdefault("ok", proc.returncode == 0)
    data.setdefault("errors", [])
    data["script"] = script_name
    data["source_tier"] = tier
    data["script_path"] = str(script_path)
    data["exit_code"] = proc.returncode
    data["tool_ms"] = tool_ms
    if stderr:
        data["stderr"] = stderr[:800]
    return data
