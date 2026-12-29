"""Single-file launcher entrypoint for kb-loom.exe (PyInstaller frozen & source safe).

Usage:
  kb-loom.exe [--port 18765] [--vault <dir>] [--open]
  kb-loom.exe --run-script <script_path> [script args...]   (internal bridge for hard scripts)
"""

from __future__ import annotations

import argparse
import json
import os
import runpy
import sys
import threading
import webbrowser
from pathlib import Path


def _run_bundled_script(argv: list[str]) -> int:
    if not argv:
        print("Missing script path after --run-script", file=sys.stderr)
        return 2
    script_path = argv[0]
    sys.argv = [script_path, *argv[1:]]
    try:
        runpy.run_path(script_path, run_name="__main__")
        return 0
    except SystemExit as exc:
        return int(exc.code) if isinstance(exc.code, int) else (0 if exc.code is None else 1)


def main() -> None:
    if len(sys.argv) >= 2 and sys.argv[1] == "--run-script":
        sys.exit(_run_bundled_script(sys.argv[2:]))

    ap = argparse.ArgumentParser(description="KB Loom local workbench server")
    ap.add_argument("--host", default="127.0.0.1")
    ap.add_argument("--port", type=int, default=0)
    ap.add_argument("--vault", default="")
    ap.add_argument("--no-open", action="store_true", help="Do not auto-open browser")
    ap.add_argument("--dsh", action="store_true", help=argparse.SUPPRESS)
    args = ap.parse_args()

    from backend.config import APP_HOME, APP_VERSION

    cfg_file = APP_HOME / "kb-loom.config.json"
    file_cfg: dict = {}
    if not args.dsh and cfg_file.is_file():
        try:
            file_cfg = json.loads(cfg_file.read_text(encoding="utf-8"))
        except Exception:
            file_cfg = {}

    port = args.port or int(file_cfg.get("port") or os.environ.get("KB_PORT") or 18765)
    vault = (
        args.vault.strip()
        or str(file_cfg.get("vault_path") or "").strip()
        or os.environ.get("VAULT_PATH", "").strip()
        or str(Path.home() / "KB-Loom")
    )
    os.environ["VAULT_PATH"] = vault
    Path(vault).mkdir(parents=True, exist_ok=True)

    if args.dsh:
        os.environ["KB_DSH_CHILD"] = "1"
        os.environ["KB_PROVIDER_MODE"] = "mock"  # skip any standalone provider discovery
        from backend.dsh_bridge import host
        assert host is not None
        sys.stdout = sys.stderr  # only the private pipe writer may emit protocol frames

    import asyncio
    import socket
    import uvicorn
    from backend.main import app

    sock = socket.socket()
    if sys.platform == "win32":
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
    address = "127.0.0.1" if args.dsh else args.host
    try:
        sock.bind((address, port))
    except OSError:
        sock.bind((address, 0))
    port = sock.getsockname()[1]
    if args.dsh:
        async def serve() -> None:
            server = uvicorn.Server(uvicorn.Config(app, access_log=False, log_level="warning"))
            host.listen()
            host.write({"type": "ready", "version": APP_VERSION, "port": port})
            await server.serve(sockets=[sock])

        asyncio.run(serve())
        return

    url = f"http://{address}:{port}/"
    print(f"KB Loom v{APP_VERSION} starting on {url}")
    print(f"Vault: {vault}")
    if not args.no_open and getattr(sys, "frozen", False):
        threading.Timer(1.2, lambda: webbrowser.open(url)).start()

    uvicorn.Server(uvicorn.Config(app, log_level="info")).run(sockets=[sock])


if __name__ == "__main__":
    main()
