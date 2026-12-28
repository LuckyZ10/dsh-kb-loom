# dsh-kb-loom · Plugin Bridge (`dsh` `web` profile)

Zero-Fork **Cordis** plugin bridge connecting **DeepSeek Harness (`dsh`)** to the local **KB Loom** workbench (`http://127.0.0.1:18765`).

> **Safety rule**: Test on the `web` profile ONLY before mounting into your daily `desktop` profile.

## Registered Capabilities (`apply(ctx, config)`)
- **Single-exit tool `kb_chief`** (`inject = ["tools"]`) — reversible disposer on unload.
- **Native slash command `/kb`** (via optional `ctx.inject(["commands"])` so minimal headless bundles stay safe).

| Command / Action | FastAPI endpoint (`:18765`) |
|---|---|
| `/kb library [q]` | `GET /api/library?q=...` |
| `/kb query <text>` | `POST /api/chief/chat` |
| `/kb ingest <filename>` | `POST /api/ingest` (`multipart/form-data`) |
| `/kb lint` | `POST /api/lint` |
| `/kb deep_read <slug>` | Returns approval proposal card first (zero silent spend) |
| `arbitrate(run_id, PASS/SKIP/REJECT)` | `POST /api/runs/{run_id}/arbitrate` (`{decision, note, save_lesson}`) |

## Mounting into `dsh` `web` Profile

Run `install.ps1` in the `dsh-kb-loom` release repo (recommended), or append the `- insert:` block from `cordis.patch.web.yml` to `~/.dsh/profiles/web/cordis.patch.yml` with `<INSTALL_DIR>` replaced by your actual folder path.
