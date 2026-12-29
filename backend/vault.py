"""Vault filesystem manager: L5 directory truth, slug rules, MD5 dedup, and raw/ hard read-only guard."""

from __future__ import annotations

import hashlib
import os
import re
import stat
from datetime import datetime, timezone
from pathlib import Path
from typing import Literal

VAULT_DIRS = [
    "raw/inbox",
    "raw/papers",
    "raw/docs",
    "raw/code",
    "raw/notes",
    "assets",
    "wiki/concepts",
    "wiki/sources",
    "wiki/entities",
    "wiki/queries",
    "views",
    "_meta",
    "lessons/knowledge",
    "lessons/workflow/review-personas",
    "lessons/workflow/evals",
    "runs",
    ".index",
]

DEFAULT_DOMAIN_MD = """# DOMAIN.md · 领域配置（人审只读）

- **domain**: AI Systems & Semiconductor Engineering (Demo Test Vault)
- **glossary**: Prefix Cache, KV Cache, Harness, Swarm, Lithography, Etch
- **reviewer_seeds**:
  - 实验与消融审稿人 (Ablation & Methodology Reviewer)
  - 系统架构与性能审稿人 (Systems & Latency Reviewer)
  - 工程落地与边界审稿人 (Boundary & Constraints Reviewer)
"""

DEFAULT_CONFIG_MD = """# config.md · 运行环境与兼容配置（人审只读）

- **vault_mode**: isolated_test_vault
- **disable_kilo**: true
- **esafenet_transcode**: auto
- **file_hash_algo**: md5
- **raw_readonly_guard**: strict
- **provider_mode**: mock
"""

SECRET_PATTERNS = [
    re.compile(r"(sk-[A-Za-z0-9_\-]{12,})"),
    re.compile(r"(gh[pousr]_[A-Za-z0-9]{16,})"),
    re.compile(r"(Bearer\s+[A-Za-z0-9\._\-]{12,})", re.IGNORECASE),
    re.compile(r"(api[_-]?key\s*[:=]\s*['\"]?[A-Za-z0-9_\-]{10,}['\"]?)", re.IGNORECASE),
]


def redact_secrets(text: str) -> str:
    """Redact potential API keys or bearer tokens before writing logs/events."""
    result = text
    for pat in SECRET_PATTERNS:
        result = pat.sub("[REDACTED_SECRET]", result)
    return result


def compute_file_md5(data: bytes) -> str:
    """Get-FileHash compatible lowercase MD5 hex digest."""
    return hashlib.md5(data).hexdigest()


def make_paper_slug(
    title: str,
    year: int | str | None = None,
    first_author: str | None = None,
) -> str:
    """Generate SSOT v1.2+ canonical slug: year-firstauthor-shorttitle (<=80 chars)."""
    yr = str(year) if year else str(datetime.now(timezone.utc).year)
    if not re.fullmatch(r"\d{4}", yr):
        yr = str(datetime.now(timezone.utc).year)

    author_raw = (first_author or "unknown").strip().lower()
    author = re.sub(r"[^a-z0-9]+", "", author_raw)[:18] or "unknown"

    stem = Path(title).stem if "." in title else title
    # Remove leading year if already present in filename
    stem = re.sub(r"^(19|20)\d{2}[\-_ ]*", "", stem)
    # Transliterate non-ASCII conservatively by keeping ASCII words or falling back to short hash
    short = re.sub(r"[^a-z0-9]+", "-", stem.lower()).strip("-")
    if not short:
        short = "doc-" + hashlib.md5(title.encode("utf-8")).hexdigest()[:8]

    prefix = f"{yr}-{author}-"
    max_short = max(8, 80 - len(prefix))
    slug = f"{prefix}{short[:max_short].rstrip('-')}"
    return slug[:80]


def detect_image_magic(data: bytes) -> str | None:
    """Check binary header magic bytes (detects standard PNG/JPEG/WEBP vs encrypted ESafeNet)."""
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if data.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if data.startswith(b"RIFF") and data[8:12] == b"WEBP":
        return "image/webp"
    if data.startswith(b"GIF87a") or data.startswith(b"GIF89a"):
        return "image/gif"
    return None


class RawReadOnlyError(PermissionError):
    """Raised when any non-ingest writer attempts to mutate or delete files under raw/."""


class VaultManager:
    """Manages isolated Vault initialization, safe paths, and raw/ hard read-only guard."""

    def __init__(self, vault_path: Path) -> None:
        self.root = Path(vault_path).resolve()

    def init_vault(self) -> Path:
        """Create empty test Vault directory tree and default _meta configs if absent."""
        self.root.mkdir(parents=True, exist_ok=True)
        for rel in VAULT_DIRS:
            (self.root / rel).mkdir(parents=True, exist_ok=True)

        domain_file = self.root / "_meta" / "DOMAIN.md"
        if not domain_file.exists():
            domain_file.write_text(DEFAULT_DOMAIN_MD, encoding="utf-8")

        config_file = self.root / "_meta" / "config.md"
        if not config_file.exists():
            config_file.write_text(DEFAULT_CONFIG_MD, encoding="utf-8")

        manifest = self.root / "_meta" / "md5_registry.json"
        if not manifest.exists():
            manifest.write_text("{}\n", encoding="utf-8")

        return self.root

    def resolve_inside(self, rel_path: str | Path) -> Path:
        """Resolve path strictly inside VAULT_PATH to prevent traversal."""
        candidate = (self.root / rel_path).resolve()
        try:
            candidate.relative_to(self.root)
        except ValueError as exc:
            raise ValueError(f"Path escapes VAULT_PATH: {rel_path}") from exc
        return candidate

    def is_under_raw(self, path: Path) -> bool:
        try:
            path.resolve().relative_to((self.root / "raw").resolve())
            return True
        except ValueError:
            return False

    def paper_data(self, slug: str, relative: str, *, write: bool = False) -> Path:
        """Keep DSH-generated data separate. Read legacy work and courses in place."""
        if not re.fullmatch(r"[a-z0-9][a-z0-9_-]{0,120}", slug):
            raise ValueError("Invalid paper slug")
        current = self.resolve_inside(f"derived/papers/{slug}/{relative}")
        legacy = self.resolve_inside(f"raw/papers/{slug}/{relative}")
        if not write:
            return current if current.exists() else legacy
        if os.environ.get("KB_DSH_CHILD") == "1" or current.exists():
            return self.assert_writable_by_bot(current)
        return legacy

    def assert_writable_by_bot(self, rel_path: str | Path, allow_raw_append: bool = False) -> Path:
        """Enforce SSOT v1.4 raw/ hard read-only protection."""
        target = self.resolve_inside(rel_path)
        if self.is_under_raw(target):
            if not allow_raw_append:
                raise RawReadOnlyError(f"raw/ is hard read-only for bots: {rel_path}")
            if target.exists():
                raise RawReadOnlyError(f"raw/ files are append-only and immutable once ingested: {rel_path}")
        return target

    def write_wiki_or_meta(self, rel_path: str | Path, content: str) -> Path:
        """Safe write helper for Wiki Bot / system outputs (never touches raw/)."""
        target = self.assert_writable_by_bot(rel_path, allow_raw_append=False)
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(content, encoding="utf-8")
        return target

    def ingest_raw_file(
        self,
        filename: str,
        content: bytes,
        year: int | None = None,
        first_author: str | None = None,
        source_kind: Literal["paper", "doc", "code", "note", "auto"] = "auto",
    ) -> dict[str, str | bool]:
        """Append-only ingest into raw/ with MD5 dedup and POSIX read-only lock (0o444)."""
        self.init_vault()
        md5 = compute_file_md5(content)
        suffix = Path(filename).suffix.lower() or ".txt"

        if source_kind == "auto":
            if suffix == ".pdf":
                source_kind = "paper"
            elif suffix in {".py", ".ts", ".tsx", ".js", ".ipynb", ".json"}:
                source_kind = "code"
            elif suffix in {".md", ".txt"}:
                source_kind = "note"
            else:
                source_kind = "doc"

        registry_path = self.root / "_meta" / "md5_registry.json"
        import json

        registry: dict[str, dict[str, str]] = json.loads(registry_path.read_text(encoding="utf-8"))
        if md5 in registry:
            existing = registry[md5]
            return {
                "duplicate": True,
                "md5": md5,
                "slug": existing["slug"],
                "rel_path": existing["rel_path"],
                "source_kind": existing["source_kind"],
                "trust": "untrusted",
            }

        slug = make_paper_slug(filename, year=year, first_author=first_author)
        if source_kind == "paper":
            paper_dir = self.root / "raw" / "papers" / slug
            (paper_dir / "images").mkdir(parents=True, exist_ok=True)
            (paper_dir / "work").mkdir(parents=True, exist_ok=True)
            rel_path = f"raw/papers/{slug}/{slug}{suffix}"
        else:
            folder = {"doc": "docs", "code": "code", "note": "notes"}[source_kind]
            rel_path = f"raw/{folder}/{slug}{suffix}"

        target = self.assert_writable_by_bot(rel_path, allow_raw_append=True)
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(content)
        # Lock source file to read-only (0o444) so accidental overwrites fail at OS level
        os.chmod(target, stat.S_IRUSR | stat.S_IRGRP | stat.S_IROTH)

        registry[md5] = {
            "slug": slug,
            "rel_path": rel_path,
            "source_kind": source_kind,
            "original_filename": filename,
            "trust": "untrusted",
            "ingested_at": datetime.now(timezone.utc).isoformat(),
        }
        registry_path.write_text(json.dumps(registry, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

        return {
            "duplicate": False,
            "md5": md5,
            "slug": slug,
            "rel_path": rel_path,
            "source_kind": source_kind,
            "trust": "untrusted",
        }

    def add_supplement(self, slug: str, filename: str, content: bytes) -> dict[str, str | int]:
        """Append supplemental material (SI/Appendix/errata/notes) under raw/papers/<slug>/supplements/."""
        if not re.fullmatch(r"[a-z0-9][a-z0-9\-_]{0,100}", slug):
            raise ValueError(f"Invalid slug: {slug}")
        paper_dir = self.resolve_inside(f"raw/papers/{slug}")
        if not paper_dir.is_dir():
            raise FileNotFoundError(f"Paper directory not found: raw/papers/{slug}")

        raw_name = Path(filename).name  # strip any directory traversal prefix
        suffix = Path(raw_name).suffix.lower() or ".txt"
        safe_stem = re.sub(r"[^a-zA-Z0-9\u4e00-\u9fff\-_]+", "-", Path(raw_name).stem).strip("-") or "supplement"
        safe_name = f"{safe_stem[:60]}{suffix}"

        sup_dir = paper_dir / "supplements"
        sup_dir.mkdir(parents=True, exist_ok=True)
        dest = sup_dir / safe_name
        # Never overwrite an existing supplement or main PDF
        if dest.exists():
            stamp = datetime.now(timezone.utc).strftime("%H%M%S")
            safe_name = f"{safe_stem[:52]}-{stamp}{suffix}"
            dest = sup_dir / safe_name

        rel_path = f"raw/papers/{slug}/supplements/{safe_name}"
        target = self.assert_writable_by_bot(rel_path, allow_raw_append=True)
        target.write_bytes(content)
        os.chmod(target, stat.S_IRUSR | stat.S_IRGRP | stat.S_IROTH)
        return {
            "slug": slug,
            "filename": safe_name,
            "rel_path": rel_path,
            "size_bytes": len(content),
            "trust": "untrusted",
        }

    def append_feedback(
        self,
        *,
        slug: str = "",
        note_id: str = "",
        issue_type: str = "question",
        quote: str = "",
        message: str,
        answer: str = "",
        provider: str = "",
    ) -> dict[str, str]:
        """Append @chief annotation / digestion feedback to lessons/workflow/feedback_log.jsonl & _meta/log.md."""
        import json
        import uuid

        self.init_vault()
        fb_dir = self.root / "lessons" / "workflow"
        fb_dir.mkdir(parents=True, exist_ok=True)
        log_jsonl = fb_dir / "feedback_log.jsonl"
        now = datetime.now(timezone.utc).isoformat()
        fb_id = f"fb_{datetime.now(timezone.utc).strftime('%Y%m%d_%H%M%S')}_{uuid.uuid4().hex[:5]}"

        entry = {
            "id": fb_id,
            "ts": now,
            "slug": slug.strip(),
            "note_id": note_id.strip(),
            "issue_type": issue_type.strip(),
            "quote": redact_secrets(quote.strip()[:1200]),
            "message": redact_secrets(message.strip()[:2000]),
            "answer": redact_secrets(answer.strip()[:2500]),
            "provider": provider,
            "status": "open",
        }
        with log_jsonl.open("a", encoding="utf-8") as f:
            f.write(json.dumps(entry, ensure_ascii=False) + "\n")

        meta_log = self.root / "_meta" / "log.md"
        meta_log.parent.mkdir(parents=True, exist_ok=True)
        md_lines = [
            f"\n## [{now[:19]}] feedback @chief · `{fb_id}` (`{entry['issue_type']}`)",
            f"- 来源：`{entry['slug'] or entry['note_id'] or 'global'}`",
        ]
        if entry["quote"]:
            md_lines.append(f"- 划选片段：`{entry['quote'][:200]}`")
        md_lines.append(f"- 反馈/提问：{entry['message']}")
        if entry["answer"]:
            md_lines.append(f"- Chief 回复 ({provider})：{entry['answer'][:300]}")
        with meta_log.open("a", encoding="utf-8") as f:
            f.write("\n".join(md_lines) + "\n")
        return entry

    def list_feedback(self, status: str | None = None, slug: str | None = None) -> list[dict[str, str]]:
        import json

        log_jsonl = self.root / "lessons" / "workflow" / "feedback_log.jsonl"
        if not log_jsonl.is_file():
            return []
        items: list[dict[str, str]] = []
        for line in log_jsonl.read_text(encoding="utf-8", errors="replace").splitlines():
            if not line.strip():
                continue
            try:
                obj = json.loads(line)
            except Exception:
                continue
            if status and status != "all" and obj.get("status") != status:
                continue
            if slug and obj.get("slug") != slug:
                continue
            items.append(obj)
        items.reverse()
        return items

    def update_feedback_status(self, fb_id: str, new_status: str) -> dict[str, str] | None:
        import json

        log_jsonl = self.root / "lessons" / "workflow" / "feedback_log.jsonl"
        if not log_jsonl.is_file():
            return None
        rows: list[dict[str, str]] = []
        updated: dict[str, str] | None = None
        for line in log_jsonl.read_text(encoding="utf-8", errors="replace").splitlines():
            if not line.strip():
                continue
            obj = json.loads(line)
            if obj.get("id") == fb_id:
                obj["status"] = new_status
                updated = obj
            rows.append(obj)
        if updated is not None:
            log_jsonl.write_text("\n".join(json.dumps(r, ensure_ascii=False) for r in rows) + "\n", encoding="utf-8")
        return updated
