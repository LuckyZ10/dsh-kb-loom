#!/usr/bin/env python3
"""Deterministic hard script #7: lint_wiki.py
Hardened SQLite edges & wiki health diagnostics:
- Dangling wikilinks / broken image assets / broken raw citations
- Orphan concept/note pages & missing source citations
- Duplicate titles & draft/needs_review pages
- human_locked page inventory
- Growth Top centrality ranking & deep_read upgrade candidates
"""

from __future__ import annotations

import json
import sqlite3
import sys
from collections import Counter
from pathlib import Path


def lint_wiki(vault_root: Path) -> dict[str, object]:
    root = vault_root.resolve()
    db_path = root / ".index" / "kb.sqlite"
    if not db_path.is_file():
        return {
            "ok": False,
            "error": f"Index missing: {db_path}",
            "dangling_links": [],
            "broken_images": [],
            "broken_cites": [],
            "orphans": [],
            "missing_cites": [],
        }

    conn = sqlite3.connect(db_path)
    conn.row_factory = sqlite3.Row
    try:
        notes = {r["id"]: dict(r) for r in conn.execute("SELECT id, title, kind, status FROM notes").fetchall()}
        assets = {r["id"] for r in conn.execute("SELECT id FROM assets").fetchall()}
        edges = [dict(r) for r in conn.execute("SELECT source, target, rel, locator FROM edges").fetchall()]
    finally:
        conn.close()

    valid_targets = set(notes.keys()) | assets
    dangling_links: list[dict[str, str]] = []
    broken_images: list[dict[str, str]] = []
    broken_cites: list[dict[str, str]] = []
    inbound: dict[str, int] = {nid: 0 for nid in notes}
    outbound: dict[str, int] = {nid: 0 for nid in notes}
    has_cite: set[str] = set()

    for e in edges:
        src, tgt, rel = e["source"], e["target"], e["rel"]
        if src in outbound:
            outbound[src] += 1
        if tgt in inbound:
            inbound[tgt] += 1
        if rel == "cite":
            has_cite.add(src)
            if tgt not in valid_targets and not (root / tgt).is_file():
                broken_cites.append({"source": src, "target": tgt, "locator": e["locator"] or ""})
        elif rel == "image":
            if not (root / tgt).is_file():
                broken_images.append({"source": src, "target": tgt})
        elif rel == "wikilink":
            if tgt not in valid_targets:
                dangling_links.append({"source": src, "target": tgt, "rel": rel})

    wiki_notes = {nid: n for nid, n in notes.items() if nid.startswith("wiki/")}
    orphans = [
        nid
        for nid, n in wiki_notes.items()
        if n["kind"] in {"concept", "note"} and inbound.get(nid, 0) == 0 and outbound.get(nid, 0) == 0
    ]
    missing_cites = [
        nid for nid, n in wiki_notes.items() if n["kind"] == "concept" and nid not in has_cite
    ]

    title_counts = Counter(n["title"].strip().lower() for n in wiki_notes.values() if n["title"])
    duplicate_titles = [t for t, cnt in title_counts.items() if cnt >= 2]

    needs_review = [
        nid for nid, n in wiki_notes.items() if n["status"] in {"draft", "needs_review"}
    ]
    human_locked: list[str] = []
    for nid in wiki_notes:
        p = root / nid
        if p.is_file():
            head = p.read_text(encoding="utf-8", errors="replace")[:400]
            if "human_locked: true" in head.lower():
                human_locked.append(nid)

    # Centrality ranking (Growth Top)
    growth_top = sorted(
        [
            {
                "id": nid,
                "title": n["title"],
                "kind": n["kind"],
                "inbound": inbound.get(nid, 0),
                "outbound": outbound.get(nid, 0),
                "score": inbound.get(nid, 0) * 2 + outbound.get(nid, 0),
            }
            for nid, n in wiki_notes.items()
        ],
        key=lambda x: x["score"],
        reverse=True,
    )[:10]

    upgrade_candidates = [
        {"source": nid, "inbound": inbound[nid]}
        for nid, n in notes.items()
        if n["kind"] == "source" and inbound.get(nid, 0) >= 2
    ]

    ok = (
        len(dangling_links) == 0
        and len(broken_images) == 0
        and len(broken_cites) == 0
        and len(missing_cites) == 0
    )

    return {
        "ok": ok,
        "summary": {
            "total_notes": len(notes),
            "wiki_notes": len(wiki_notes),
            "assets": len(assets),
            "edges": len(edges),
            "dangling_count": len(dangling_links),
            "broken_image_count": len(broken_images),
            "broken_cite_count": len(broken_cites),
            "orphan_count": len(orphans),
            "missing_cite_count": len(missing_cites),
        },
        "dangling_links": dangling_links,
        "broken_images": broken_images,
        "broken_cites": broken_cites,
        "orphans": orphans,
        "missing_cites": missing_cites,
        "duplicate_titles": duplicate_titles,
        "needs_review": needs_review,
        "human_locked": human_locked,
        "growth_top": growth_top,
        "upgrade_candidates": upgrade_candidates,
    }


def main() -> int:
    if len(sys.argv) < 2:
        print(json.dumps({"ok": False, "error": "Usage: lint_wiki.py <vault_root>"}))
        return 2
    res = lint_wiki(Path(sys.argv[1]))
    print(json.dumps(res, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
