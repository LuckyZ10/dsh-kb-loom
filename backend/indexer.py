"""Rebuildable SQLite FTS5 index (.index/kb.sqlite), auto index.md, and Graph contract builder."""

from __future__ import annotations

import hashlib
import json
import re
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterator

from backend.models import GraphEdge, GraphNode, GraphResponse
from backend.vault import VaultManager

SCHEMA_VERSION = 2

DOMAIN_KEYWORDS: tuple[tuple[str, tuple[str, ...]], ...] = (
    ("ai-agent", ("agent", "harness", "prompt", "prefix cache", "kv cache", "subagent", "rag", "eval", "multi-bot", "swarm")),
    ("semi", ("litho", "etch", "ald", "cvd", "cmos", "wafer", "transistor", "finfet", "metrology", "overlay", "chamber", "chuck", "dram", "nand", "foundry", "cmp", "刻蚀", "光刻", "晶圆", "半导体", "等离子体", "量测", "套刻")),
    ("reading", ("book", "chapter", "reading", "读书", "精读", "笔记")),
)

SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS schema_migrations (
  version INTEGER PRIMARY KEY,
  applied_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS notes (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  kind TEXT NOT NULL,
  domain TEXT DEFAULT 'incubating',
  owner_bot TEXT,
  status TEXT DEFAULT 'active',
  content_hash TEXT,
  updated_at TEXT
);

CREATE TABLE IF NOT EXISTS assets (
  id TEXT PRIMARY KEY,
  source_id TEXT,
  source_page INTEGER,
  mime_type TEXT,
  caption TEXT,
  ocr_text TEXT,
  content_hash TEXT
);

CREATE TABLE IF NOT EXISTS edges (
  source TEXT NOT NULL,
  target TEXT NOT NULL,
  rel TEXT NOT NULL,
  locator TEXT DEFAULT '',
  PRIMARY KEY (source, target, rel, locator)
);

CREATE TABLE IF NOT EXISTS runs (
  run_id TEXT PRIMARY KEY,
  pipeline TEXT NOT NULL,
  status TEXT NOT NULL,
  started_at TEXT,
  ended_at TEXT,
  total_in_tokens INTEGER DEFAULT 0,
  total_cached_tokens INTEGER DEFAULT 0,
  events_path TEXT
);

CREATE INDEX IF NOT EXISTS idx_notes_domain_kind ON notes(domain, kind);
CREATE INDEX IF NOT EXISTS idx_edges_target ON edges(target);
CREATE INDEX IF NOT EXISTS idx_assets_source ON assets(source_id);
"""

FTS_V2_SQL = """
DROP TABLE IF EXISTS fts_docs;
CREATE VIRTUAL TABLE fts_docs USING fts5(
  doc_id UNINDEXED,
  doc_kind UNINDEXED,
  domain UNINDEXED,
  title,
  body,
  tokenize='trigram'
);
"""


def _infer_domain(text: str, explicit: str | None = None) -> str:
    if explicit and explicit.strip():
        return explicit.strip().lower()
    # Ignore system status banners & wiki-bot boilerplates so words like "LLM" / "harness" don't hijack domain!
    clean_lines = [
        ln for ln in text.splitlines()
        if not ln.lstrip().startswith(("> ⚠️", "> ✅", "- **输入 / 输出留痕**", "- **原始文件"))
    ]
    low = "\n".join(clean_lines).lower()
    best_dom = "incubating"
    best_score = 0
    for dom, kws in DOMAIN_KEYWORDS:
        score = sum(low.count(k) for k in kws)
        if score > best_score:
            best_score = score
            best_dom = dom
    return best_dom

WIKILINK_RE = re.compile(r"\[\[([^\]|#]+)(?:#([^\]|]+))?(?:\|[^\]]+)?\]\]")
IMG_LINK_RE = re.compile(r"!\[[^\]]*\]\(([^)]+)\)")
RAW_CITE_RE = re.compile(r"(raw/[^\s\)\]`\"',;]+?)(#[A-Za-z0-9_\-]+)?(?=[\s\)\]`\"',;]|$)")


def _sha256_text(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()[:16]


def parse_frontmatter(text: str) -> tuple[dict[str, str], str]:
    """Minimal dependency-free YAML frontmatter parser."""
    if not text.startswith("---\n"):
        return {}, text
    end = text.find("\n---\n", 4)
    if end == -1:
        return {}, text
    raw_block = text[4:end]
    body = text[end + 5 :]
    meta: dict[str, str] = {}
    for line in raw_block.splitlines():
        if ":" not in line or line.strip().startswith("#"):
            continue
        k, v = line.split(":", 1)
        meta[k.strip()] = v.strip().strip('"').strip("'")
    return meta, body


def _extract_h1(body: str, fallback: str) -> str:
    for line in body.splitlines():
        stripped = line.strip()
        if stripped.startswith("# "):
            return stripped[2:].strip()
    return fallback


class VaultIndexer:
    """Maintains rebuildable .index/kb.sqlite, snapshots, pinned layout, and auto index.md."""

    def __init__(self, vault_path: Path) -> None:
        self.vm = VaultManager(vault_path)
        self.root = self.vm.root
        self.db_path = self.root / ".index" / "kb.sqlite"
        self.snapshots_dir = self.root / ".index" / "snapshots"
        self.pins_path = self.root / ".index" / "pinned_positions.json"

    @contextmanager
    def _connect(self) -> Iterator[sqlite3.Connection]:
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        conn = sqlite3.connect(self.db_path, timeout=5.0)
        conn.row_factory = sqlite3.Row
        try:
            conn.execute("PRAGMA journal_mode=WAL")
            conn.execute("PRAGMA synchronous=NORMAL")
            conn.execute("PRAGMA busy_timeout=5000")
            conn.execute("PRAGMA foreign_keys=ON")
            conn.executescript(SCHEMA_SQL)
            cols = {r["name"] for r in conn.execute("PRAGMA table_info(notes)").fetchall()}
            if "domain" not in cols:
                conn.execute("ALTER TABLE notes ADD COLUMN domain TEXT DEFAULT 'incubating'")
                conn.execute("UPDATE notes SET content_hash = NULL")
            cur_ver = conn.execute("SELECT COALESCE(MAX(version), 0) FROM schema_migrations").fetchone()[0]
            if cur_ver < SCHEMA_VERSION:
                conn.executescript(FTS_V2_SQL)
                conn.execute("UPDATE notes SET content_hash = NULL")
                conn.execute(
                    "INSERT OR REPLACE INTO schema_migrations (version, applied_at) VALUES (?, ?)",
                    (SCHEMA_VERSION, datetime.now(timezone.utc).isoformat()),
                )
            yield conn
            conn.commit()
        except Exception:
            conn.rollback()
            raise
        finally:
            conn.close()

    def ensure_schema(self) -> None:
        self.vm.init_vault()
        with self._connect():
            pass

    def rebuild(self, full: bool = False, save_snapshot: bool = False) -> dict[str, Any]:
        """Incrementally sync (or fully rebuild) SQLite FTS5 index from vault files."""
        self.vm.init_vault()
        if full:
            for suffix in ("", "-wal", "-shm"):
                p = Path(str(self.db_path) + suffix)
                if p.exists():
                    p.unlink()

        with self._connect() as conn:
            existing_hashes = {
                row["id"]: row["content_hash"]
                for row in conn.execute("SELECT id, content_hash FROM notes").fetchall()
            }
            seen_notes: set[str] = set()
            seen_assets: set[str] = set()

            # Rebuild edges cleanly from current file truth so deletions never leave ghost edges
            conn.execute("DELETE FROM edges")

            # 1. Index raw sources (papers/<slug> + docs/code/notes)
            raw_root = self.root / "raw"
            if raw_root.exists():
                for p in sorted(raw_root.rglob("*")):
                    if not p.is_file():
                        continue
                    rel = p.relative_to(self.root).as_posix()
                    if rel.startswith("raw/inbox/") or "/work/" in rel or "/images/" in rel:
                        continue
                    if p.name == "close_reading.md" or p.name == "references.txt":
                        continue
                    seen_notes.add(rel)
                    chash = _sha256_text(f"{rel}:{p.stat().st_size}:{int(p.stat().st_mtime)}")
                    title = p.parent.name if rel.startswith("raw/papers/") else p.stem
                    conn.execute(
                        """
                        INSERT INTO notes (id, title, kind, owner_bot, status, content_hash, updated_at)
                        VALUES (?, ?, 'source', 'ingest-bot', 'active', ?, ?)
                        ON CONFLICT(id) DO UPDATE SET
                          title=excluded.title, content_hash=excluded.content_hash, updated_at=excluded.updated_at
                        """,
                        (rel, title, chash, datetime.now(timezone.utc).isoformat()),
                    )

            # 2. Index assets + .meta.md
            assets_root = self.root / "assets"
            if assets_root.exists():
                for meta_file in sorted(assets_root.rglob("*.meta.md")):
                    text = meta_file.read_text(encoding="utf-8", errors="replace")
                    fm, body = parse_frontmatter(text)
                    asset_rel = meta_file.relative_to(self.root).as_posix().removesuffix(".meta.md")
                    if fm.get("image_file"):
                        asset_rel = (meta_file.parent / fm["image_file"]).relative_to(self.root).as_posix()
                    elif not (self.root / asset_rel).exists():
                        for ext in (".jpg", ".png", ".jpeg", ".webp", ".svg"):
                            if (self.root / f"{asset_rel}{ext}").exists():
                                asset_rel = f"{asset_rel}{ext}"
                                break
                    seen_assets.add(asset_rel)
                    chash = _sha256_text(text)
                    caption = fm.get("caption", "") or _extract_h1(body, Path(asset_rel).name)
                    ocr_text = fm.get("ocr_text", "") or body.strip()[:800]
                    source_ref = fm.get("source_ref", "")
                    source_id = source_ref.split("#")[0] if source_ref else ""
                    page_num = None
                    if "#p" in source_ref:
                        m = re.search(r"#p(\d+)", source_ref)
                        if m:
                            page_num = int(m.group(1))
                    conn.execute(
                        """
                        INSERT INTO assets (id, source_id, source_page, mime_type, caption, ocr_text, content_hash)
                        VALUES (?, ?, ?, ?, ?, ?, ?)
                        ON CONFLICT(id) DO UPDATE SET
                          source_id=excluded.source_id, source_page=excluded.source_page,
                          caption=excluded.caption, ocr_text=excluded.ocr_text, content_hash=excluded.content_hash
                        """,
                        (asset_rel, source_id, page_num, fm.get("mime_type", "image/png"), caption, ocr_text, chash),
                    )
                    conn.execute("DELETE FROM fts_docs WHERE doc_id = ?", (asset_rel,))
                    conn.execute(
                        "INSERT INTO fts_docs (doc_id, doc_kind, domain, title, body) VALUES (?, 'asset', 'all', ?, ?)",
                        (asset_rel, caption, f"{caption}\n{ocr_text}"),
                    )
                    if source_id:
                        locator = f"#p{page_num}" if page_num else ""
                        conn.execute(
                            "INSERT OR IGNORE INTO edges (source, target, rel, locator) VALUES (?, ?, 'cite', ?)",
                            (asset_rel, source_id, locator),
                        )

            # 3. Index wiki/ and lessons/ Markdown files
            md_files: list[Path] = []
            for base_dir in ("wiki", "lessons"):
                d = self.root / base_dir
                if d.exists():
                    md_files.extend(sorted(d.rglob("*.md")))

            # Map stem -> canonical rel_path for wikilink resolution
            stem_to_id: dict[str, str] = {}
            for md in md_files:
                rel = md.relative_to(self.root).as_posix()
                stem_to_id[md.stem.lower()] = rel
                stem_to_id[rel.lower()] = rel
                stem_to_id[rel.removesuffix(".md").lower()] = rel

            for md in md_files:
                rel = md.relative_to(self.root).as_posix()
                seen_notes.add(rel)
                text = md.read_text(encoding="utf-8", errors="replace")
                fm, body = parse_frontmatter(text)
                chash = _sha256_text(text)

                if rel.startswith("lessons/"):
                    default_kind = "lesson"
                    default_owner = "lint-bot"
                elif rel.startswith("wiki/"):
                    parts = rel.split("/")
                    cat = parts[1].lower() if len(parts) >= 3 else "note"
                    # Normalize common plural wiki dir names to friendly singular kind only where legacy tests expect it
                    singular_map = {"concepts": "concept", "sources": "source"}
                    default_kind = singular_map.get(cat, cat)
                    default_owner = "wiki-bot"
                else:
                    default_kind = "note"
                    default_owner = "wiki-bot"

                kind = (fm.get("kind") or fm.get("category") or default_kind).strip().lower()
                if not kind:
                    kind = default_kind
                title = fm.get("title") or _extract_h1(body, md.stem)
                domain = _infer_domain(f"{title}\n{body}", fm.get("domain"))
                owner_bot = fm.get("owner_bot", default_owner)
                status = fm.get("status", "active")

                if existing_hashes.get(rel) != chash or full:
                    conn.execute(
                        """
                        INSERT INTO notes (id, title, kind, domain, owner_bot, status, content_hash, updated_at)
                        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                        ON CONFLICT(id) DO UPDATE SET
                          title=excluded.title, kind=excluded.kind, domain=excluded.domain, owner_bot=excluded.owner_bot,
                          status=excluded.status, content_hash=excluded.content_hash, updated_at=excluded.updated_at
                        """,
                        (rel, title, kind, domain, owner_bot, status, chash, datetime.now(timezone.utc).isoformat()),
                    )
                    conn.execute("DELETE FROM fts_docs WHERE doc_id = ?", (rel,))
                    conn.execute(
                        "INSERT INTO fts_docs (doc_id, doc_kind, domain, title, body) VALUES (?, 'note', ?, ?, ?)",
                        (rel, domain, title, body),
                    )

                # Extract [[wikilinks]]
                for m in WIKILINK_RE.finditer(text):
                    raw_target = m.group(1).strip()
                    locator = f"#{m.group(2).strip()}" if m.group(2) else ""
                    key = raw_target.removesuffix(".md").lower()
                    target_id = stem_to_id.get(key, f"wiki/concepts/{raw_target}.md")
                    if target_id != rel:
                        conn.execute(
                            "INSERT OR IGNORE INTO edges (source, target, rel, locator) VALUES (?, ?, 'wikilink', ?)",
                            (rel, target_id, locator),
                        )

                # Extract image links
                for m in IMG_LINK_RE.finditer(text):
                    img_target = m.group(1).strip().lstrip("./")
                    while img_target.startswith("../"):
                        img_target = img_target[3:]
                    conn.execute(
                        "INSERT OR IGNORE INTO edges (source, target, rel, locator) VALUES (?, ?, 'image', '')",
                        (rel, img_target),
                    )

                # Extract raw citations (raw/...#pXX)
                for m in RAW_CITE_RE.finditer(text):
                    raw_ref = m.group(1).strip()
                    locator = (m.group(2) or "").strip()
                    conn.execute(
                        "INSERT OR IGNORE INTO edges (source, target, rel, locator) VALUES (?, ?, 'cite', ?)",
                        (rel, raw_ref, locator),
                    )

            # Prune removed notes & assets
            for old_id in list(existing_hashes.keys()):
                if old_id not in seen_notes:
                    conn.execute("DELETE FROM notes WHERE id = ?", (old_id,))
                    conn.execute("DELETE FROM fts_docs WHERE doc_id = ?", (old_id,))

            existing_assets = {r["id"] for r in conn.execute("SELECT id FROM assets").fetchall()}
            for old_asset in existing_assets - seen_assets:
                conn.execute("DELETE FROM assets WHERE id = ?", (old_asset,))
                conn.execute("DELETE FROM fts_docs WHERE doc_id = ?", (old_asset,))

            conn.commit()
            counts = {
                "notes": conn.execute("SELECT COUNT(*) FROM notes").fetchone()[0],
                "assets": conn.execute("SELECT COUNT(*) FROM assets").fetchone()[0],
                "edges": conn.execute("SELECT COUNT(*) FROM edges").fetchone()[0],
                "runs": conn.execute("SELECT COUNT(*) FROM runs").fetchone()[0],
            }

        self.generate_index_md()
        if save_snapshot:
            self.save_graph_snapshot()
        return counts

    def generate_index_md(self) -> Path:
        """Auto-generate read-only <VAULT_PATH>/index.md strictly from kb.sqlite counts."""
        with self._connect() as conn:
            notes = conn.execute("SELECT id, title, kind, owner_bot, status FROM notes ORDER BY kind, id").fetchall()
            assets = conn.execute("SELECT id, caption, source_id, source_page FROM assets ORDER BY id").fetchall()
            edge_count = conn.execute("SELECT COUNT(*) FROM edges").fetchone()[0]
            run_count = conn.execute("SELECT COUNT(*) FROM runs").fetchone()[0]

        by_kind: dict[str, list[sqlite3.Row]] = {}
        for row in notes:
            by_kind.setdefault(row["kind"], []).append(row)

        lines = [
            "<!-- AUTO-GENERATED BY kb.sqlite INDEXER. DO NOT EDIT BY HAND OR LLM. -->",
            "# Vault Index（自动目录视图）",
            "",
            f"- 更新时间：`{datetime.now(timezone.utc).isoformat()}`",
            f"- 知识页/来源总数：`{len(notes)}` ｜ 图表附件：`{len(assets)}` ｜ 关系边：`{edge_count}` ｜ 运行记录：`{run_count}`",
            "",
        ]
        known_order = [
            "concept",
            "concepts",
            "algorithm",
            "algorithms",
            "equipment",
            "application",
            "applications",
            "defect",
            "defects",
            "doping",
            "characterization",
            "processing",
            "growth",
            "material",
            "materials",
            "dataset",
            "datasets",
            "comparison",
            "comparisons",
            "topic",
            "topics",
            "entity",
            "entities",
            "query",
            "queries",
            "source",
            "sources",
            "note",
            "lesson",
        ]
        ordered_kinds = [k for k in known_order if k in by_kind] + sorted(
            k for k in by_kind if k not in known_order
        )
        for kind in ordered_kinds:
            rows = by_kind.get(kind, [])
            if not rows:
                continue
            lines.append(f"## {kind} ({len(rows)})")
            for r in rows:
                lines.append(f"- `{r['id']}` — **{r['title']}** (`{r['owner_bot'] or '-'}` · `{r['status']}`)")
            lines.append("")

        if assets:
            lines.append(f"## assets ({len(assets)})")
            for a in assets:
                loc = f" · {a['source_id']}#p{a['source_page']}" if a["source_id"] else ""
                lines.append(f"- `{a['id']}` — {a['caption']}{loc}")
            lines.append("")

        out = self.root / "index.md"
        out.write_text("\n".join(lines), encoding="utf-8")
        return out

    def record_run(
        self,
        run_id: str,
        pipeline: str,
        status: str,
        started_at: str,
        ended_at: str | None = None,
        total_in_tokens: int = 0,
        total_cached_tokens: int = 0,
        events_path: str = "",
    ) -> None:
        with self._connect() as conn:
            conn.execute(
                """
                INSERT INTO runs (run_id, pipeline, status, started_at, ended_at, total_in_tokens, total_cached_tokens, events_path)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(run_id) DO UPDATE SET
                  status=excluded.status, ended_at=excluded.ended_at,
                  total_in_tokens=excluded.total_in_tokens, total_cached_tokens=excluded.total_cached_tokens
                """,
                (run_id, pipeline, status, started_at, ended_at, total_in_tokens, total_cached_tokens, events_path),
            )
            conn.commit()

    def list_runs(self) -> list[dict[str, Any]]:
        self.ensure_schema()
        with self._connect() as conn:
            rows = conn.execute("SELECT * FROM runs ORDER BY started_at DESC").fetchall()
            return [dict(r) for r in rows]

    def search_fts(self, query: str, domain: str | None = None, limit: int = 20) -> list[dict[str, Any]]:
        self.ensure_schema()
        tokens = re.findall(r"[\w\u4e00-\u9fff]+", query.strip())
        if not tokens:
            return []
        active = (domain or "").strip().lower()
        if active == "all":
            active = ""
        long_tokens = [t for t in tokens if len(t) >= 3]
        with self._connect() as conn:
            if long_tokens and len(long_tokens) == len(tokens):
                expr = " ".join(f'"{t}"' for t in long_tokens)
                if active:
                    rows = conn.execute(
                        """
                        SELECT doc_id, doc_kind, domain, title, snippet(fts_docs, 4, '[', ']', '...', 18) AS snippet
                        FROM fts_docs
                        WHERE fts_docs MATCH ? AND domain = ?
                        ORDER BY bm25(fts_docs)
                        LIMIT ?
                        """,
                        (expr, active, limit),
                    ).fetchall()
                else:
                    rows = conn.execute(
                        """
                        SELECT doc_id, doc_kind, domain, title, snippet(fts_docs, 4, '[', ']', '...', 18) AS snippet
                        FROM fts_docs
                        WHERE fts_docs MATCH ?
                        ORDER BY bm25(fts_docs)
                        LIMIT ?
                        """,
                        (expr, limit),
                    ).fetchall()
            else:
                clauses = ["(title LIKE ? OR body LIKE ?)"] * len(tokens)
                params: list[Any] = []
                for t in tokens:
                    lk = f"%{t}%"
                    params.extend([lk, lk])
                where = " AND ".join(clauses)
                if active:
                    where += " AND domain = ?"
                    params.append(active)
                params.append(limit)
                rows = conn.execute(
                    f"""
                    SELECT doc_id, doc_kind, domain, title, substr(body, 1, 140) AS snippet
                    FROM fts_docs
                    WHERE {where}
                    LIMIT ?
                    """,
                    params,
                ).fetchall()
            return [dict(r) for r in rows]

    def _list_versions(self) -> list[str]:
        if not self.snapshots_dir.exists():
            return []
        vers = [p.stem for p in self.snapshots_dir.glob("v*.json")]
        vers.sort(key=lambda v: int(v[1:]) if v[1:].isdigit() else 0)
        return vers

    @staticmethod
    def _derive_category(node_id: str, kind: str) -> str:
        """Map node path / kind to Obsidian-aligned display category (matches wiki/<dir>/)."""
        if node_id.startswith("raw/"):
            return "raw"
        if node_id.startswith("assets/") or kind == "asset":
            return "assets"
        if node_id.startswith("lessons/") or kind == "lesson":
            return "lessons"
        if node_id.startswith("wiki/"):
            parts = node_id.split("/")
            if len(parts) >= 3:
                return parts[1].lower()
        plural_map = {
            "concept": "concepts",
            "source": "sources",
            "algorithm": "algorithms",
            "application": "applications",
            "defect": "defects",
            "entity": "entities",
            "material": "materials",
            "dataset": "datasets",
            "comparison": "comparisons",
            "topic": "topics",
            "query": "queries",
        }
        return plural_map.get(kind.lower(), kind.lower() or "notes")

    def _build_grounding_maps(
        self,
        nodes: list[GraphNode],
        edges: list[GraphEdge],
    ) -> tuple[dict[str, list[dict[str, Any]]], dict[str, list[dict[str, Any]]]]:
        """Build per-node grounding figures and raw source refs (direct + 1-hop via cited paper)."""
        node_by_id = {n.id: n for n in nodes}
        assets_by_id: dict[str, dict[str, Any]] = {}
        assets_by_source: dict[str, list[dict[str, Any]]] = {}

        for n in nodes:
            if n.kind == "asset" or n.id.startswith("assets/"):
                aid = n.id
                fig = {
                    "id": aid,
                    "url": f"/api/assets/file?id={aid}",
                    "caption": n.title,
                    "kind": "table" if "/tbl_" in aid.lower() or Path(aid).name.lower().startswith("tbl_") else "figure",
                    "source_id": str(n.meta.get("source_id") or ""),
                    "source_page": n.meta.get("source_page"),
                }
                assets_by_id[n.id] = fig
                if fig["source_id"]:
                    assets_by_source.setdefault(fig["source_id"], []).append(fig)

        # Also query live DB assets table in case snapshot lacks meta fields
        if self.db_path.exists():
            try:
                with self._connect() as conn:
                    for a in conn.execute("SELECT id, caption, source_id, source_page FROM assets ORDER BY id").fetchall():
                        aid = a["id"]
                        if aid not in assets_by_id:
                            fig = {
                                "id": aid,
                                "url": f"/api/assets/file?id={aid}",
                                "caption": a["caption"] or Path(aid).name,
                                "kind": "table" if "/tbl_" in aid.lower() or Path(aid).name.lower().startswith("tbl_") else "figure",
                                "source_id": a["source_id"] or "",
                                "source_page": a["source_page"],
                            }
                            assets_by_id[aid] = fig
                            if fig["source_id"]:
                                assets_by_source.setdefault(fig["source_id"], []).append(fig)
            except Exception:
                pass

        direct_figs: dict[str, list[dict[str, Any]]] = {}
        raw_sources: dict[str, list[dict[str, Any]]] = {}
        cite_targets: dict[str, list[str]] = {}
        for e in edges:
            if e.rel == "image" and e.target in assets_by_id:
                direct_figs.setdefault(e.source, []).append(assets_by_id[e.target])
            elif e.rel == "cite" and e.target.startswith("raw/"):
                cite_targets.setdefault(e.source, []).append(e.target)
                raw_sources.setdefault(e.source, []).append(
                    {"ref": e.target, "locator": e.locator or "", "title": node_by_id[e.target].title if e.target in node_by_id else Path(e.target).stem}
                )

        # Deduplicate figures (direct first, then cited paper's figures)
        node_figs: dict[str, list[dict[str, Any]]] = {}
        for n in nodes:
            if n.kind == "asset" or n.id.startswith("raw/"):
                continue
            seen: set[str] = set()
            merged: list[dict[str, Any]] = []
            for f in direct_figs.get(n.id, []):
                if f["id"] not in seen:
                    seen.add(f["id"])
                    merged.append(f)
            for src_id in cite_targets.get(n.id, []):
                for f in assets_by_source.get(src_id, []):
                    if f["id"] not in seen:
                        seen.add(f["id"])
                        merged.append(f)
            if merged:
                node_figs[n.id] = merged

        # Deduplicate raw sources per node
        dedup_sources: dict[str, list[dict[str, Any]]] = {}
        for nid, items in raw_sources.items():
            seen_s: set[tuple[str, str]] = set()
            out_s: list[dict[str, Any]] = []
            for it in items:
                key = (it["ref"], it["locator"])
                if key not in seen_s:
                    seen_s.add(key)
                    out_s.append(it)
            dedup_sources[nid] = out_s

        return node_figs, dedup_sources

    def _build_current_nodes_edges(self, domain: str | None = None) -> tuple[list[GraphNode], list[GraphEdge], list[dict[str, Any]]]:
        self.ensure_schema()
        active = (domain or "").strip().lower()
        if active == "all":
            active = ""
        with self._connect() as conn:
            # Count domains over distilled wiki/knowledge nodes only so planet pills match visible graph
            domain_rows = conn.execute(
                "SELECT COALESCE(NULLIF(domain, ''), 'incubating') AS d, COUNT(*) AS cnt FROM notes WHERE id NOT LIKE 'raw/%' GROUP BY d ORDER BY cnt DESC, d"
            ).fetchall()
            if active:
                note_rows = conn.execute(
                    "SELECT id, title, kind, COALESCE(NULLIF(domain, ''), 'incubating') AS domain, owner_bot, status FROM notes WHERE COALESCE(NULLIF(domain, ''), 'incubating') = ? ORDER BY id",
                    (active,),
                ).fetchall()
            else:
                note_rows = conn.execute(
                    "SELECT id, title, kind, COALESCE(NULLIF(domain, ''), 'incubating') AS domain, owner_bot, status FROM notes ORDER BY id"
                ).fetchall()
            asset_rows = conn.execute("SELECT id, caption, source_id, source_page FROM assets ORDER BY id").fetchall()
            edge_rows = conn.execute("SELECT source, target, rel, locator FROM edges ORDER BY source, target").fetchall()

        nodes_map: dict[str, GraphNode] = {}
        for r in note_rows:
            kind = str(r["kind"] or "note").strip().lower()
            category = self._derive_category(r["id"], kind)
            nodes_map[r["id"]] = GraphNode(
                id=r["id"],
                title=r["title"],
                kind=kind,
                category=category,
                domain=r["domain"],
                owner_bot=r["owner_bot"],
                status=r["status"] or "active",
            )
        allowed_sources = set(nodes_map.keys())
        filtered_edge_rows = [e for e in edge_rows if not active or e["source"] in allowed_sources]
        referenced_assets = {e["target"] for e in filtered_edge_rows if e["rel"] == "image"}

        for a in asset_rows:
            if not active or a["id"] in referenced_assets:
                nodes_map[a["id"]] = GraphNode(
                    id=a["id"],
                    title=a["caption"] or Path(a["id"]).name,
                    kind="asset",
                    category="assets",
                    domain=active or "all",
                    owner_bot="ingest-bot",
                    status="active",
                    meta={"source_id": a["source_id"], "source_page": a["source_page"]},
                )

        edges: list[GraphEdge] = []
        for e in filtered_edge_rows:
            rel = e["rel"] if e["rel"] in {"wikilink", "cite", "image", "owns", "review"} else "wikilink"
            if e["target"] not in nodes_map:
                t_kind = "asset" if rel == "image" else ("source" if rel == "cite" else "concept")
                nodes_map[e["target"]] = GraphNode(
                    id=e["target"],
                    title=Path(e["target"]).stem,
                    kind=t_kind,
                    category=self._derive_category(e["target"], t_kind),
                    domain=active or "incubating",
                    owner_bot="lint-bot",
                    status="dangling",
                )
            edges.append(GraphEdge(source=e["source"], target=e["target"], rel=rel, locator=e["locator"] or ""))

        domains = [{"id": r["d"], "count": int(r["cnt"])} for r in domain_rows]
        return list(nodes_map.values()), edges, domains

    def save_graph_snapshot(self) -> str:
        """Persist immutable full version snapshot (v1, v2, ...) for Diff highlighting."""
        self.snapshots_dir.mkdir(parents=True, exist_ok=True)
        versions = self._list_versions()
        next_num = (int(versions[-1][1:]) + 1) if versions else 1
        ver = f"v{next_num}"
        nodes, edges, _ = self._build_current_nodes_edges()
        payload = {
            "version": ver,
            "created_at": datetime.now(timezone.utc).isoformat(),
            "nodes": [n.model_dump() for n in nodes],
            "edges": [e.model_dump() for e in edges],
        }
        (self.snapshots_dir / f"{ver}.json").write_text(
            json.dumps(payload, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
        )
        return ver

    def get_graph(
        self,
        version: str | None = None,
        diff_from: str | None = None,
        domain: str | None = None,
        include_raw: bool = False,
        include_assets: bool = False,
    ) -> GraphResponse:
        """Return Obsidian-style knowledge constellation (default: wiki/<category>/ only, hiding raw/ & assets/)."""
        versions = self._list_versions()
        active = (domain or "").strip().lower()
        if active == "all":
            active = ""
        if version and (self.snapshots_dir / f"{version}.json").exists():
            snap = json.loads((self.snapshots_dir / f"{version}.json").read_text(encoding="utf-8"))
            all_nodes = [GraphNode(**n) for n in snap["nodes"]]
            all_edges = [GraphEdge(**e) for e in snap["edges"]]
            cur_ver = version
            _, _, domains = self._build_current_nodes_edges()
        else:
            all_nodes, all_edges, domains = self._build_current_nodes_edges(domain=domain)
            cur_ver = versions[-1] if versions else None

        # Normalize categories and enrich grounding metadata (figures & raw sources) BEFORE filtering
        for n in all_nodes:
            if not n.category:
                n.category = self._derive_category(n.id, n.kind)
        node_figs, node_sources = self._build_grounding_maps(all_nodes, all_edges)

        hidden_raw = 0
        hidden_assets = 0
        visible_nodes: list[GraphNode] = []
        for n in all_nodes:
            is_raw = n.id.startswith("raw/")
            is_asset = n.kind == "asset" or n.id.startswith("assets/")
            if is_raw and not include_raw:
                hidden_raw += 1
                continue
            if is_asset and not include_assets:
                hidden_assets += 1
                continue
            meta = dict(n.meta or {})
            if n.id in node_figs:
                meta["figures"] = node_figs[n.id]
            if n.id in node_sources:
                meta["raw_sources"] = node_sources[n.id]
            visible_nodes.append(n.model_copy(update={"meta": meta}))

        visible_ids = {n.id for n in visible_nodes}
        visible_edges = [
            e for e in all_edges if e.source in visible_ids and e.target in visible_ids
        ]

        # Compute node degree across visible edges (drives Obsidian circle size)
        deg_map: dict[str, int] = {nid: 0 for nid in visible_ids}
        for e in visible_edges:
            if e.source in deg_map:
                deg_map[e.source] += 1
            if e.target in deg_map:
                deg_map[e.target] += 1
        visible_nodes = [n.model_copy(update={"degree": deg_map.get(n.id, 0)}) for n in visible_nodes]

        cat_counts: dict[str, int] = {}
        for n in visible_nodes:
            cat = n.category or self._derive_category(n.id, n.kind)
            cat_counts[cat] = cat_counts.get(cat, 0) + 1
        categories = [
            {"id": k, "count": v}
            for k, v in sorted(cat_counts.items(), key=lambda kv: (-kv[1], kv[0]))
        ]

        diff_added_nodes: list[str] = []
        diff_added_edges: list[str] = []
        base_ver = diff_from
        if not base_ver and len(versions) >= 2 and (version is None or version == versions[-1]):
            base_ver = versions[-2]
        if base_ver and (self.snapshots_dir / f"{base_ver}.json").exists():
            prev = json.loads((self.snapshots_dir / f"{base_ver}.json").read_text(encoding="utf-8"))
            prev_active_ids = {n["id"] for n in prev["nodes"] if n.get("status") != "dangling"}
            prev_edge_keys = {f"{e['source']}->{e['target']}:{e['rel']}" for e in prev["edges"]}
            diff_added_nodes = [
                n.id for n in visible_nodes if n.status != "dangling" and n.id not in prev_active_ids
            ]
            diff_added_edges = [
                f"{e.source}->{e.target}:{e.rel}"
                for e in visible_edges
                if f"{e.source}->{e.target}:{e.rel}" not in prev_edge_keys
            ]

        return GraphResponse(
            nodes=visible_nodes,
            edges=visible_edges,
            versions=versions,
            current_version=cur_ver,
            diff_added_nodes=diff_added_nodes,
            diff_added_edges=diff_added_edges,
            domains=domains,
            categories=categories,
            hidden_counts={"raw": hidden_raw, "assets": hidden_assets},
            active_domain=active or "all",
        )

    def get_note_grounding(self, note_id: str) -> dict[str, Any]:
        """Return grounding figures, raw sources, and 1-hop related knowledge pages for inspector."""
        all_nodes, all_edges, _ = self._build_current_nodes_edges()
        node_by_id = {n.id: n for n in all_nodes}
        node_figs, node_sources = self._build_grounding_maps(all_nodes, all_edges)
        related: list[dict[str, str]] = []
        seen_rel: set[str] = set()
        for e in all_edges:
            if e.rel in {"image", "cite"}:
                continue
            other = None
            direction = ""
            if e.source == note_id and not e.target.startswith(("raw/", "assets/")):
                other = e.target
                direction = "out"
            elif e.target == note_id and not e.source.startswith(("raw/", "assets/")):
                other = e.source
                direction = "in"
            if other and other not in seen_rel:
                seen_rel.add(other)
                onode = node_by_id.get(other)
                related.append(
                    {
                        "id": other,
                        "title": onode.title if onode else Path(other).stem,
                        "category": onode.category if onode else self._derive_category(other, "concept"),
                        "status": onode.status if onode else "dangling",
                        "direction": direction,
                    }
                )
        return {
            "figures": node_figs.get(note_id, []),
            "raw_sources": node_sources.get(note_id, []),
            "related": related,
        }

    def get_pinned_positions(self) -> dict[str, dict[str, float]]:
        if not self.pins_path.exists():
            return {}
        try:
            return json.loads(self.pins_path.read_text(encoding="utf-8"))
        except Exception:
            return {}

    def save_pinned_positions(self, positions: dict[str, dict[str, float]]) -> dict[str, dict[str, float]]:
        merged = self.get_pinned_positions()
        merged.update(positions)
        self.pins_path.parent.mkdir(parents=True, exist_ok=True)
        self.pins_path.write_text(json.dumps(merged, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        return merged

    def get_topic_view(self, topic: str) -> dict[str, Any]:
        """Serve views/<topic>/data/*.json directly for hot-refresh React Flow Board (View C slot)."""
        topic_dir = self.vm.resolve_inside(f"views/{topic}/data")
        if not topic_dir.exists():
            return {
                "topic": topic,
                "status": "not_initialized",
                "datasets": {},
                "note": "View C topic data slot reserved for V0.2 topic-aligner.",
            }
        datasets: dict[str, Any] = {}
        for jf in sorted(topic_dir.glob("*.json")):
            datasets[jf.stem] = json.loads(jf.read_text(encoding="utf-8"))
        return {"topic": topic, "status": "ready", "datasets": datasets}

    def list_library_items(
        self,
        domain: str | None = None,
        status: str | None = None,
        kind: str | None = None,
        q: str | None = None,
    ) -> dict[str, Any]:
        """Return inventory of all ingested raw sources with digestion status, supplements, and filter facets."""
        self.ensure_schema()
        with self._connect() as conn:
            note_rows = {
                r["id"]: dict(r)
                for r in conn.execute("SELECT id, title, kind, COALESCE(NULLIF(domain, ''), 'incubating') AS domain FROM notes").fetchall()
            }
            edge_rows = conn.execute("SELECT source, target, rel FROM edges").fetchall()

        # Count distilled wiki pages linked to each raw source or source note
        linked_by_target: dict[str, set[str]] = {}
        for e in edge_rows:
            src, tgt = str(e["source"]), str(e["target"])
            if src.startswith("wiki/") and not src.startswith("wiki/sources/"):
                linked_by_target.setdefault(tgt, set()).add(src)

        items: list[dict[str, Any]] = []

        # 1. Papers under raw/papers/<slug>/
        papers_root = self.root / "raw" / "papers"
        if papers_root.exists():
            for pdir in sorted(papers_root.iterdir()):
                if not pdir.is_dir():
                    continue
                slug = pdir.name
                main_files = [
                    p for p in sorted(pdir.iterdir())
                    if p.is_file() and p.name not in {"close_reading.md", "references.txt"}
                ]
                main_file = next((p for p in main_files if p.suffix.lower() == ".pdf"), main_files[0] if main_files else None)
                if main_file is None:
                    continue
                raw_rel = main_file.relative_to(self.root).as_posix()

                src_note_path = self.root / "wiki" / "sources" / f"{slug}.md"
                deep_note_path = self.root / "wiki" / "sources" / f"{slug}-deep-reading.md"
                close_read_path = pdir / "close_reading.md"
                has_fast = src_note_path.is_file()
                has_deep = deep_note_path.is_file() or close_read_path.is_file()
                if has_fast and not has_deep:
                    fm, _ = parse_frontmatter(src_note_path.read_text(encoding="utf-8", errors="replace"))
                    if fm.get("close_reading", "").lower() == "true":
                        has_deep = True
                dig_status = "deep" if has_deep else ("fast" if has_fast else "raw_only")

                # Title & domain from wiki source note or rough_read_packet
                title = slug
                dom = "incubating"
                provider_used = ""
                if src_note_path.is_file():
                    fm, body = parse_frontmatter(src_note_path.read_text(encoding="utf-8", errors="replace"))
                    title = fm.get("title") or _extract_h1(body, slug)
                    provider_used = fm.get("rough_read_provider", "")
                    dom = _infer_domain(f"{title}\n{body}", fm.get("domain"))

                pkt_path = self.vm.paper_data(slug, "work/rough_read_packet.json")
                full_chars = 0
                inc_chars = 0
                refs_status = "pending"
                refs_count = 0
                if pkt_path.is_file():
                    try:
                        pkt = json.loads(pkt_path.read_text(encoding="utf-8"))
                        full_chars = int(pkt.get("full_text_chars") or 0)
                        inc_chars = int(pkt.get("included_chars") or 0)
                        refs_status = str(pkt.get("references_status") or "pending")
                        refs_count = int(pkt.get("references_lines_count") or 0)
                        if title == slug and pkt.get("title_guess"):
                            title = str(pkt["title_guess"])
                    except Exception:
                        pass
                else:
                    ext_path = self.vm.paper_data(slug, "work/extracted_text.txt")
                    if ext_path.is_file():
                        full_chars = len(ext_path.read_text(encoding="utf-8", errors="replace"))
                references = self.vm.paper_data(slug, "references.txt")
                if refs_status == "pending" and references.is_file():
                    refs_lines = [ln for ln in references.read_text(encoding="utf-8", errors="replace").splitlines() if ln.strip()]
                    refs_status = "ok"
                    refs_count = len(refs_lines)

                assets_dir = self.root / "assets" / slug
                fig_count = (
                    sum(1 for f in assets_dir.iterdir() if f.is_file() and f.suffix.lower() in {".jpg", ".jpeg", ".png", ".webp"})
                    if assets_dir.is_dir()
                    else 0
                )

                sup_dir = pdir / "supplements"
                supplements = [
                    {
                        "filename": sf.name,
                        "rel_path": sf.relative_to(self.root).as_posix(),
                        "size_bytes": sf.stat().st_size,
                    }
                    for sf in (sorted(sup_dir.iterdir()) if sup_dir.is_dir() else [])
                    if sf.is_file()
                ]

                linked_pages = sorted(
                    linked_by_target.get(raw_rel, set())
                    | linked_by_target.get(f"wiki/sources/{slug}.md", set())
                )

                items.append(
                    {
                        "slug": slug,
                        "title": title,
                        "kind": "paper",
                        "domain": dom,
                        "status": dig_status,
                        "raw_rel_path": raw_rel,
                        "size_bytes": main_file.stat().st_size,
                        "full_text_chars": full_chars,
                        "included_chars": inc_chars,
                        "figures_count": fig_count,
                        "references_status": refs_status,
                        "references_lines_count": refs_count,
                        "provider": provider_used,
                        "supplements": supplements,
                        "linked_wiki_count": len(linked_pages),
                        "source_note_id": f"wiki/sources/{slug}.md" if has_fast else None,
                        "deep_note_id": f"wiki/sources/{slug}-deep-reading.md" if deep_note_path.is_file() else None,
                        "updated_at": datetime.fromtimestamp(main_file.stat().st_mtime, tz=timezone.utc).isoformat(),
                    }
                )

        # 2. Non-PDF sources under raw/{docs,code,notes}/
        for folder, k_label in (("docs", "doc"), ("code", "code"), ("notes", "note")):
            fdir = self.root / "raw" / folder
            if not fdir.exists():
                continue
            for p in sorted(fdir.iterdir()):
                if not p.is_file():
                    continue
                slug = p.stem
                raw_rel = p.relative_to(self.root).as_posix()
                src_note_path = self.root / "wiki" / "sources" / f"{slug}.md"
                has_fast = src_note_path.is_file()
                dom = note_rows.get(f"wiki/sources/{slug}.md", {}).get("domain") or _infer_domain(p.stem)
                title = slug
                if src_note_path.is_file():
                    fm, body = parse_frontmatter(src_note_path.read_text(encoding="utf-8", errors="replace"))
                    title = fm.get("title") or _extract_h1(body, slug)
                linked_pages = sorted(linked_by_target.get(raw_rel, set()) | linked_by_target.get(f"wiki/sources/{slug}.md", set()))
                items.append(
                    {
                        "slug": slug,
                        "title": title,
                        "kind": k_label,
                        "domain": dom,
                        "status": "fast" if has_fast else "raw_only",
                        "raw_rel_path": raw_rel,
                        "size_bytes": p.stat().st_size,
                        "full_text_chars": p.stat().st_size if k_label in {"note", "code"} else 0,
                        "included_chars": 0,
                        "figures_count": 0,
                        "references_status": "not_applicable",
                        "references_lines_count": 0,
                        "provider": "",
                        "supplements": [],
                        "linked_wiki_count": len(linked_pages),
                        "source_note_id": f"wiki/sources/{slug}.md" if has_fast else None,
                        "deep_note_id": None,
                        "updated_at": datetime.fromtimestamp(p.stat().st_mtime, tz=timezone.utc).isoformat(),
                    }
                )

        # Compute facets over ALL items before applying filters
        facets: dict[str, list[dict[str, Any]]] = {"status": [], "domain": [], "kind": []}
        for key in ("status", "domain", "kind"):
            cnt: dict[str, int] = {}
            for it in items:
                val = str(it.get(key) or "")
                cnt[val] = cnt.get(val, 0) + 1
            facets[key] = [{"id": k, "count": v} for k, v in sorted(cnt.items(), key=lambda kv: (-kv[1], kv[0]))]

        # Apply filters
        d_f = (domain or "").strip().lower()
        s_f = (status or "").strip().lower()
        k_f = (kind or "").strip().lower()
        q_f = (q or "").strip().lower()

        filtered = []
        for it in items:
            if d_f and d_f != "all" and it["domain"].lower() != d_f:
                continue
            if s_f and s_f != "all" and it["status"].lower() != s_f:
                continue
            if k_f and k_f != "all" and it["kind"].lower() != k_f:
                continue
            if q_f and q_f not in it["title"].lower() and q_f not in it["slug"].lower() and q_f not in it["raw_rel_path"].lower():
                continue
            filtered.append(it)

        filtered.sort(key=lambda x: str(x.get("updated_at", "")), reverse=True)
        return {"total": len(items), "count": len(filtered), "items": filtered, "facets": facets}
