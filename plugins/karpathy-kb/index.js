/**
 * Zero-Fork dsh (DeepSeek Harness) Cordis plugin bridge for dsh-kb-loom (v0.2.6).
 *
 * Silky-smooth UX:
 * - Single exit: ONE tool `kb_chief` (with `output { schema, render }`) + `/kb` command.
 * - Silent auto-start (`ensureBackendRunning`): when `baseUrl` is loopback and unreachable,
 *   spawns local FastAPI backend in background (`windowsHide: true`, zero flashing console),
 *   waits for `/api/health`, and cleanly terminates ONLY the child it spawned on unload.
 * - All outbound fetches use AbortController timeout (default 15s).
 */

import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const name = "karpathy-kb";
export const inject = ["tools"];

const DEFAULT_BASE_URL = "http://127.0.0.1:18765";
const DEFAULT_TIMEOUT_MS = 15000;
const AUTO_START_WAIT_MS = 12000;

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PLUGIN_REPO_ROOT = path.resolve(__dirname, "../..");

const VERDICT_TO_DECISION = {
  PASS: "approve",
  APPROVE: "approve",
  APPROVED: "approve",
  FIX_LATER: "skip",
  SKIP: "skip",
  REJECT: "reject",
  KEEP_A: "keep_a",
  KEEP_B: "keep_b",
};

const managedChildren = new Map(); // baseUrl -> ChildProcess (owned by this plugin only)

function isLoopbackUrl(urlStr) {
  try {
    const h = new URL(urlStr).hostname.toLowerCase();
    return h === "127.0.0.1" || h === "localhost" || h === "::1";
  } catch {
    return false;
  }
}

function readLocalConfig(repoRoot) {
  try {
    const cfgFile = path.join(repoRoot, "kb-loom.config.json");
    if (fs.existsSync(cfgFile)) {
      return JSON.parse(fs.readFileSync(cfgFile, "utf8"));
    }
  } catch {
    // ignore malformed optional config
  }
  return {};
}

async function probeHealth(root, timeoutMs = 1200) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${root}/api/health`, { signal: controller.signal });
    if (!res.ok) return null;
    return await res.json().catch(() => ({ ok: true }));
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function findSpawnCommand(root, repoRoot) {
  const u = new URL(root);
  const port = u.port || "18765";
  const host = u.hostname || "127.0.0.1";
  const localCfg = readLocalConfig(repoRoot);
  const vaultPath = localCfg.vault_path || process.env.VAULT_PATH || path.join(os.homedir(), "KB-Loom");

  // Prefer bundled standalone kb-loom.exe if placed next to repo or plugin
  const exeCandidates = [
    path.join(repoRoot, "kb-loom.exe"),
    path.join(repoRoot, "dist-stable", "release", "kb-loom.exe"),
  ];
  for (const exe of exeCandidates) {
    if (fs.existsSync(exe)) {
      return { cmd: exe, args: ["--host", host, "--port", port, "--vault", vaultPath, "--no-open"], cwd: repoRoot, vaultPath };
    }
  }

  // Fallback: local source FastAPI server via Python (zero black console on Windows)
  if (fs.existsSync(path.join(repoRoot, "backend", "main.py"))) {
    const pyCmd = process.platform === "win32" ? "python" : "python3";
    return {
      cmd: pyCmd,
      args: ["-m", "uvicorn", "backend.main:app", "--host", host, "--port", port],
      cwd: repoRoot,
      vaultPath,
    };
  }
  return null;
}

/**
 * Ensure local loopback KB Loom backend is running; spawns silently only if absent.
 */
export async function ensureBackendRunning(baseUrl = DEFAULT_BASE_URL, { repoRoot = PLUGIN_REPO_ROOT, autoStart = true } = {}) {
  const root = String(baseUrl).replace(/\/$/, "");
  const alive = await probeHealth(root);
  if (alive) return { ok: true, alreadyRunning: true, health: alive };
  if (!autoStart || !isLoopbackUrl(root)) return { ok: false, reason: "unreachable_remote_or_autostart_disabled" };

  if (!managedChildren.has(root)) {
    const spec = findSpawnCommand(root, repoRoot);
    if (!spec) return { ok: false, reason: "backend_not_found" };
    try {
      fs.mkdirSync(spec.vaultPath, { recursive: true });
      const child = spawn(spec.cmd, spec.args, {
        cwd: spec.cwd,
        env: { ...process.env, VAULT_PATH: spec.vaultPath },
        stdio: "ignore",
        windowsHide: true,
      });
      child.on("exit", () => {
        if (managedChildren.get(root) === child) managedChildren.delete(root);
      });
      child.on("error", () => {
        if (managedChildren.get(root) === child) managedChildren.delete(root);
      });
      managedChildren.set(root, child);
    } catch (err) {
      return { ok: false, reason: `spawn_failed: ${err?.message || String(err)}` };
    }
  }

  const deadline = Date.now() + AUTO_START_WAIT_MS;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 350));
    const h = await probeHealth(root, 1000);
    if (h) return { ok: true, started: true, health: h };
  }
  return { ok: false, reason: "start_timeout" };
}

export function stopManagedBackend(baseUrl) {
  const root = baseUrl ? String(baseUrl).replace(/\/$/, "") : null;
  for (const [key, child] of [...managedChildren.entries()]) {
    if (root && key !== root) continue;
    try {
      child.kill();
    } catch {
      // ignore already exited
    }
    managedChildren.delete(key);
  }
}

/**
 * Deterministic parser for `/kb ...` hard-trigger commands.
 * Returns null if the message does not start with `/kb`.
 */
export function parseKbCommand(text) {
  const trimmed = String(text || "").trim();
  if (!trimmed.startsWith("/kb")) return null;
  const rest = trimmed.slice(3).trim();
  if (/^(status|状态)$/i.test(rest)) {
    return { action: "status", target: "", note: "" };
  }
  if (!rest || /^(lint|体检)$/i.test(rest)) {
    return { action: "lint", target: "", note: "" };
  }
  if (/^(library|lib|图书馆|台账)/i.test(rest)) {
    return { action: "library", target: rest.replace(/^(library|lib|图书馆|台账)\s*/i, "").trim(), note: "" };
  }
  if (/^(query|查|问)\s+/i.test(rest)) {
    return { action: "query", target: rest.replace(/^(query|查|问)\s+/i, "").trim(), note: "" };
  }
  if (/^(deep_read|精读)\s+/i.test(rest)) {
    return { action: "deep_read", target: rest.replace(/^(deep_read|精读)\s+/i, "").trim(), note: "" };
  }
  if (/^(ingest|收|入库)\s+/i.test(rest)) {
    return { action: "ingest", target: rest.replace(/^(ingest|收|入库)\s+/i, "").trim(), note: "" };
  }
  return { action: "query", target: rest, note: "" };
}

async function fetchWithTimeout(url, options = {}, timeoutMs = DEFAULT_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } catch (err) {
    if (err?.name === "AbortError") {
      throw new Error(`karpathy-kb 请求超时（>${timeoutMs}ms）：${url}（请确认本地工作台服务正在运行）`);
    }
    throw new Error(`karpathy-kb 无法连接后端 ${url}：${err?.message || String(err)}（可运行 kb-loom.exe 或 start.ps1）`);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Forward a single-exit `kb_chief` call to the local dsh-kb-loom FastAPI service.
 */
export async function dispatchKbChief({
  baseUrl = DEFAULT_BASE_URL,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  autoStart = true,
  repoRoot = PLUGIN_REPO_ROOT,
  action,
  target = "",
  note = "",
  content = "",
}) {
  const root = String(baseUrl).replace(/\/$/, "");

  if (action === "status") {
    const h = await ensureBackendRunning(root, { repoRoot, autoStart: false });
    return {
      ok: h.ok,
      action: "status",
      workbench: root,
      running: h.ok,
      health: h.health || null,
      summary: h.ok
        ? `KB Loom 正在运行（v${h.health?.version || "?"} · Vault: ${h.health?.vault_path || "?"}）：${root}`
        : `KB Loom 未启动（将在下次调用 /kb 或 kb_chief 时自动拉起，或双击 kb-loom.exe）：${root}`,
    };
  }

  // Silently auto-start local backend on demand (zero flashing console window!)
  if (autoStart && action !== "deep_read") {
    await ensureBackendRunning(root, { repoRoot, autoStart: true });
  }

  const reqJson = async (method, reqPath, body) => {
    const res = await fetchWithTimeout(
      `${root}${reqPath}`,
      {
        method,
        headers: body !== undefined ? { "Content-Type": "application/json" } : undefined,
        body: body !== undefined ? JSON.stringify(body) : undefined,
      },
      timeoutMs
    );
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(`karpathy-kb HTTP ${res.status}: ${data.detail || data.error || res.statusText}`);
    }
    return data;
  };

  switch (action) {
    case "lint": {
      const data = await reqJson("POST", "/api/lint", undefined);
      return {
        ok: true,
        action: "lint",
        run_id: data.run_id,
        workbench: root,
        summary: `已启动体检任务 ${data.run_id}，工作台：${root}`,
      };
    }
    case "library": {
      const qs = target ? `?q=${encodeURIComponent(target)}` : "";
      const data = await reqJson("GET", `/api/library${qs}`);
      return {
        ok: true,
        action: "library",
        workbench: root,
        total: data.total,
        count: data.count,
        items: (data.items || []).map((it) => ({
          slug: it.slug,
          title: it.title,
          status: it.status,
          domain: it.domain,
          full_text_chars: it.full_text_chars,
          figures_count: it.figures_count,
          supplements_count: (it.supplements || []).length,
        })),
      };
    }
    case "ingest": {
      const filename = target || "note.md";
      const fileContent = content || `# ${filename}\n\n${note}`.trim();
      const fd = new FormData();
      fd.append("file", new Blob([fileContent], { type: "text/markdown" }), filename);
      const res = await fetchWithTimeout(`${root}/api/ingest`, { method: "POST", body: fd }, timeoutMs);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(`karpathy-kb HTTP ${res.status}: ${data.detail || data.error || res.statusText}`);
      }
      return {
        ok: true,
        action: "ingest",
        slug: data.slug,
        run_id: data.run_id,
        workbench: root,
        summary: `已启动 fast_ingest（${data.slug} · ${data.run_id}），工作台：${root}`,
      };
    }
    case "deep_read":
      return {
        ok: true,
        action: "deep_read",
        needs_approval: true,
        workbench: root,
        summary: `deep_read（${target || "未指定"}）属于高成本 Swarm 精读流程，请先在工作台（${root}）确认后再执行。`,
      };
    case "arbitrate": {
      if (!target) throw new Error("arbitrate requires target=run_id");
      const norm = String(note || "PASS").trim().toUpperCase();
      const decision = VERDICT_TO_DECISION[norm] || "approve";
      const data = await reqJson("POST", `/api/runs/${encodeURIComponent(target)}/arbitrate`, {
        decision,
        note: content || "",
        save_lesson: true,
      });
      return { ok: true, action: "arbitrate", ...data };
    }
    case "query":
    default: {
      const data = await reqJson("POST", "/api/chief/chat", { message: target || note });
      return { ok: true, action: "query", workbench: root, ...data };
    }
  }
}

export const KB_CHIEF_TOOL_SCHEMA = {
  name: "kb_chief",
  description:
    "唯一知识库出口工具（dsh-kb-loom）。支持状态(status)、入库(ingest)、查看图书馆台账(library)、精读提案(deep_read)、体检断链(lint)、证据检索(query)与人工裁定(arbitrate)。本地后端未启动时自动拉起。",
  parameters: {
    type: "object",
    required: ["action"],
    properties: {
      action: { type: "string", enum: ["status", "ingest", "library", "deep_read", "lint", "query", "arbitrate"] },
      target: { type: "string", description: "文件名、slug、查询词或 run_id" },
      note: { type: "string", description: "补充备注或裁定 verdict（如 PASS/FIX_LATER/REJECT）" },
      content: { type: "string", description: "ingest 时的文本内容（可选）" },
    },
  },
  output: {
    schema: { type: "object" },
    render: (_args, value) => [{ type: "text", text: JSON.stringify(value, null, 2) }],
  },
};

function formatCommandResult(res) {
  if (!res) return "（无返回）";
  if (res.action === "library") {
    const lines = (res.items || []).map(
      (it) => `- [${it.status}] **${it.title}** (\`${it.domain}\`, 图表 ${it.figures_count}, 全文 ${it.full_text_chars} 字)`
    );
    return (
      `图书馆台账（共 ${res.total ?? lines.length} 条 · 工作台：${res.workbench}）：\n` +
      (lines.join("\n") || "（暂无匹配资料）")
    );
  }
  if (res.summary) return res.summary;
  if (res.reply) return res.reply;
  return JSON.stringify(res);
}

export function apply(ctx, config = {}) {
  const baseUrl = config.baseUrl || DEFAULT_BASE_URL;
  const timeoutMs = Number(config.timeoutMs) > 0 ? Number(config.timeoutMs) : DEFAULT_TIMEOUT_MS;
  const autoStart = config.autoStart !== false;
  const disposers = [];

  // 1) Register native `/kb` slash command FIRST (isolated from tool registration)
  const registerKbCommand = (targetCtx) => {
    try {
      const commands = targetCtx?.get?.("commands") || targetCtx?.commands;
      if (!commands || typeof commands.register !== "function") return;
      const disposeCmd = commands.register({
        name: "kb",
        description: "dsh-kb-loom 唯一入口：/kb status | /kb library | /kb query <问题> | /kb ingest <文件名> | /kb lint | /kb deep_read <slug>",
        input: { hint: "[status|library|query|ingest|lint|deep_read] [target]" },
        handler: async ({ rawInput = "", signal } = {}) => {
          if (signal?.aborted) signal.throwIfAborted();
          const parsed = parseKbCommand(`/kb ${String(rawInput || "").trim()}`);
          try {
            const res = await dispatchKbChief({ baseUrl, timeoutMs, autoStart, ...parsed });
            return { kind: "success", text: formatCommandResult(res) };
          } catch (err) {
            return { kind: "error", text: `karpathy-kb 调用失败：${err?.message || String(err)}` };
          }
        },
      });
      if (typeof disposeCmd === "function") disposers.push(disposeCmd);
    } catch (err) {
      console.error("[karpathy-kb] failed to register /kb command:", err?.message || err);
    }
  };

  if (typeof ctx?.inject === "function") {
    try {
      const disposeInject = ctx.inject(["commands"], (c) => registerKbCommand(c));
      if (typeof disposeInject === "function") disposers.push(disposeInject);
    } catch {
      registerKbCommand(ctx);
    }
  } else {
    registerKbCommand(ctx);
  }

  // 2) Register `kb_chief` tool separately (isolated in try/catch)
  try {
    const tools = ctx?.get?.("tools") || ctx?.tools;
    if (tools && typeof tools.register === "function") {
      const disposeTool = tools.register({
        ...KB_CHIEF_TOOL_SCHEMA,
        execute: (args) => dispatchKbChief({ baseUrl, timeoutMs, autoStart, ...(args || {}) }),
      });
      if (typeof disposeTool === "function") disposers.push(disposeTool);
    }
  } catch (err) {
    console.error("[karpathy-kb] failed to register kb_chief tool:", err?.message || err);
  }

  // Clean up only the backend child spawned by THIS plugin instance
  disposers.push(() => stopManagedBackend(baseUrl));

  return () => {
    while (disposers.length) {
      const fn = disposers.pop();
      try {
        fn();
      } catch {
        // ignore cleanup errors on unload
      }
    }
  };
}
