"""Startup environment doctor check (SSOT v1.4/v1.5)."""

from __future__ import annotations

import json
import shutil
import sqlite3
import sys
from dataclasses import asdict, dataclass
from pathlib import Path

from backend.config import AppConfig, SCRIPTS_DIR, get_config
from backend.vault import VaultManager, detect_image_magic

REQUIRED_SCRIPTS = [
    "analyze_pdf.py",
    "extract_figures_v2.py",
    "verify_figures.py",
    "extract_references.py",
    "verify_article.py",
    "scan_unicode.py",
    "lint_wiki.py",
    "check_evolution.py",
]


@dataclass
class CheckResult:
    name: str
    status: str  # "ok" | "warn" | "fail"
    detail: str


def run_doctor(cfg: AppConfig | None = None, init_vault: bool = True) -> dict[str, object]:
    cfg = cfg or get_config()
    checks: list[CheckResult] = []

    # 1. Python version
    py_ver = f"{sys.version_info.major}.{sys.version_info.minor}.{sys.version_info.micro}"
    checks.append(
        CheckResult(
            "python_runtime",
            "ok" if sys.version_info >= (3, 10) else "fail",
            f"Python {py_ver}",
        )
    )

    # 2. SQLite + FTS5
    try:
        conn = sqlite3.connect(":memory:")
        conn.execute("CREATE VIRTUAL TABLE _fts_test USING fts5(title, body)")
        conn.close()
        checks.append(CheckResult("sqlite_fts5", "ok", f"SQLite {sqlite3.sqlite_version} + FTS5 ready"))
    except Exception as exc:  # pragma: no cover
        checks.append(CheckResult("sqlite_fts5", "fail", f"FTS5 unavailable: {exc}"))

    # 3. PDF & Image libs + magic check
    try:
        import PIL  # noqa: F401
        import pypdf  # noqa: F401

        png_magic = detect_image_magic(b"\x89PNG\r\n\x1a\n\x00\x00")
        checks.append(
            CheckResult(
                "pdf_and_image_magic",
                "ok" if png_magic == "image/png" else "fail",
                f"pypdf + Pillow ready; magic check={png_magic}",
            )
        )
    except Exception as exc:
        checks.append(CheckResult("pdf_and_image_magic", "fail", str(exc)))

    # 4. Node.js for frontend
    node_bin = shutil.which("node")
    checks.append(
        CheckResult(
            "node_runtime",
            "ok" if node_bin else "warn",
            f"node found at {node_bin}" if node_bin else "node not found on PATH",
        )
    )

    # 5. Isolated test Vault
    vm = VaultManager(cfg.vault_path)
    if init_vault:
        vm.init_vault()
    vault_ok = (cfg.vault_path / "raw" / "papers").is_dir() and (cfg.vault_path / "wiki").is_dir()
    checks.append(
        CheckResult(
            "isolated_vault",
            "ok" if vault_ok else "fail",
            f"VAULT_PATH={cfg.vault_path}",
        )
    )

    # 6. 8 deterministic hard scripts (with custom/ hot-swap visibility)
    from backend.scripts_runner import list_script_sources

    sources = list_script_sources(REQUIRED_SCRIPTS)
    missing = [name for name, info in sources.items() if info["tier"] == "missing"]
    custom_count = sum(1 for info in sources.values() if info["tier"] == "custom")
    builtin_count = sum(1 for info in sources.values() if info["tier"] == "builtin")
    checks.append(
        CheckResult(
            "hard_scripts_8",
            "ok" if not missing else "warn",
            f"All 8 ready (builtin={builtin_count}, custom_override={custom_count})"
            if not missing
            else f"Missing {len(missing)}: {', '.join(missing)}",
        )
    )

    # 7. Provider routing & credentials
    if cfg.mode == "live":
        has_key = cfg.has_live_credentials()
        checks.append(
            CheckResult(
                "provider_routing",
                "ok" if has_key else "warn",
                "live mode with API key configured"
                if has_key
                else "live mode requested but DSH_SECRET_LLM_API_KEY unset (will fallback to mock)",
            )
        )
    else:
        checks.append(
            CheckResult(
                "provider_routing",
                "ok",
                f"mock deterministic mode active ({len(cfg.routes)} per-bot routes configured)",
            )
        )

    overall = "ok"
    if any(c.status == "fail" for c in checks):
        overall = "fail"
    elif any(c.status == "warn" for c in checks):
        overall = "warn"

    return {
        "overall": overall,
        "vault_path": str(cfg.vault_path),
        "mode": cfg.mode,
        "checks": [asdict(c) for c in checks],
    }


if __name__ == "__main__":
    report = run_doctor()
    print(json.dumps(report, indent=2, ensure_ascii=False))
    sys.exit(1 if report["overall"] == "fail" else 0)
