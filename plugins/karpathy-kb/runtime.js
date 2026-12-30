// Dependency checks are read-only. Only the owner UI may start provisioning.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const windows = process.platform === "win32";
const python = windows ? "python" : "python3";
const versionCheck = "import sys; sys.exit(0 if sys.version_info >= (3, 11) else 2)";
const check = "import sys; assert sys.version_info >= (3, 11); import fastapi,uvicorn,pydantic,httpx,multipart,pypdf,fitz,yaml,PIL,pdfplumber,numpy,aiofiles";
const ready = { state: "ready", message: "运行环境已就绪" };
const missing = { state: "missing", message: "缺少 Python 3.11+ 或论文处理依赖" };

function run(program, args, options, timeout = 15000) {
  return new Promise(resolve => {
    const child = spawn(program, args, { ...options, windowsHide: true, stdio: "ignore", timeout });
    child.once("error", () => resolve(false));
    child.once("exit", code => resolve(code === 0));
  });
}

export class Runtime {
  constructor(root, home, env, execute = run) {
    this.root = root;
    this.execute = execute;
    this.env = env;
    this.requirements = path.join(root, "requirements.txt");
    const revision = createHash("sha256").update(fs.readFileSync(this.requirements)).digest("hex").slice(0, 16);
    this.dir = path.join(home, "runtime", process.platform + "-" + process.arch + "-" + revision);
    this.local = path.join(this.dir, windows ? "Scripts/python.exe" : "bin/python");
    this.marker = path.join(this.dir, ".ready");
    this.exe = path.join(root, "kb-loom.exe");
    this.cancel = new AbortController();
  }

  // Keep startup on the fast path. A half-built virtual environment is never selected.
  command() {
    if (windows && fs.existsSync(this.exe)) return { cmd: this.exe, args: [] };
    const installed = fs.existsSync(this.marker) && fs.existsSync(this.local);
    return { cmd: installed ? this.local : python, args: ["-m", "backend.launcher"] };
  }

  test(program, args, timeout) {
    const env = { ...this.env, PIP_CONFIG_FILE: os.devNull, NETRC: os.devNull, UV_NO_CONFIG: "1" };
    return this.execute(program, args, { cwd: this.root, env, signal: this.cancel.signal }, timeout);
  }

  async candidates() {
    const [system, uv] = await Promise.all([
      this.test(python, ["-I", "-c", versionCheck]), this.test("uv", ["--version"]),
    ]);
    const launcher = !system && windows && await this.test("py", ["-3", "-I", "-c", versionCheck]);
    return { system, launcher, uv };
  }

  async inspect() {
    if (this.progress) return this.progress;
    if (!fs.existsSync(path.join(this.root, "frontend/dist/index.html"))) {
      return { state: "incomplete", message: "工作台文件不完整，请从 GitHub 正式包重新安装。" };
    }
    const { cmd } = this.command();
    if (cmd === this.exe) return { ...ready, message: "已找到配套的 kb-loom.exe" };
    this.checking ??= this.test(cmd, ["-B", "-c", check]).finally(() => { this.checking = null; });
    const ok = await this.checking;
    if (ok || this.progress) return this.progress ?? ready;
    const { system, launcher, uv } = await this.candidates();
    return system || launcher || uv ? missing :
      { state: "prerequisite", message: "请先安装 Python 3.11+ 或 uv，确保 DSH 能通过 PATH 启动它，然后重启 DSH。" };
  }

  prepare() {
    if (this.job) return this.progress;
    this.progress = { state: "working", message: "正在检查 Python 和 uv…" };
    this.job = this.install().then(() => { this.progress = null; }).catch(() => {
      this.progress = { state: "failed", message: "环境准备失败。请检查网络、磁盘空间及 Python 的 venv 支持，然后重试。" };
    }).finally(() => { this.job = null; });
    return this.progress;
  }

  async install() {
    const { system, launcher, uv } = await this.candidates();
    if (!system && !launcher && !uv) throw new Error("missing runtime");
    this.progress = { state: "working", message: "正在创建 KB Loom 独立环境…" };
    fs.mkdirSync(path.dirname(this.dir), { recursive: true });
    const create = system || launcher
      ? await this.test(launcher ? "py" : python, [...(launcher ? ["-3"] : []), "-I", "-m", "venv", this.dir], 90000)
      : await this.test("uv", ["venv", "--no-project", "--allow-existing", "--python", "3.12", this.dir], 180000);
    if (!create || !await this.test(this.local, ["-I", "-c", "import sys; assert sys.prefix != sys.base_prefix"])) {
      throw new Error("venv");
    }
    this.progress = { state: "working", message: "正在从 PyPI 安装论文处理依赖…" };
    const packages = ["--only-binary", ":all:", "-r", this.requirements];
    const installed = uv
      ? await this.test("uv", ["pip", "install", "--python", this.local, ...packages], 300000)
      : await this.test(this.local, ["-I", "-m", "pip", "--isolated", "--disable-pip-version-check",
          "--no-input", "--require-virtualenv", "install", ...packages], 300000);
    if (!installed || !await this.test(this.local, ["-I", "-c", check])) throw new Error("dependencies");
    fs.writeFileSync(this.marker, "ok\n");
  }
}
