/**
 * Zero-Fork dsh (DeepSeek Harness) Cordis plugin bridge for dsh-kb-loom (v0.2.4).
 *
 * Design:
 * - Single exit for natural language: ONE tool `kb_chief(action, target, note, content)`
 *   with explicit `output { schema, render }` required by `dsh-tools`.
 * - Native slash command `/kb` registered FIRST and isolated from tool registration
 *   so a failure in one never prevents the other from registering.
 * - All outbound fetch calls use an AbortController timeout (default 15s) to prevent hangs.
 */

export const name = "karpathy-kb";
export const inject = ["tools"];

const DEFAULT_BASE_URL = "http://127.0.0.1:18765";
const DEFAULT_TIMEOUT_MS = 15000;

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

/**
 * Deterministic parser for `/kb ...` hard-trigger commands.
 * Returns null if the message does not start with `/kb`.
 */
export function parseKbCommand(text) {
  const trimmed = String(text || "").trim();
  if (!trimmed.startsWith("/kb")) return null;
  const rest = trimmed.slice(3).trim();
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
    throw new Error(`karpathy-kb 无法连接后端 ${url}：${err?.message || String(err)}（请先运行 start.ps1）`);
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
  action,
  target = "",
  note = "",
  content = "",
}) {
  const root = String(baseUrl).replace(/\/$/, "");

  const reqJson = async (method, path, body) => {
    const res = await fetchWithTimeout(
      `${root}${path}`,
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
        summary: `已启动体检任务 ${data.run_id}，可在透明窗查看实时管线：${root}`,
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
        summary: `已启动 fast_ingest（${data.slug} · ${data.run_id}），可在透明窗查看实时管线：${root}`,
      };
    }
    case "deep_read":
      return {
        ok: true,
        action: "deep_read",
        needs_approval: true,
        workbench: root,
        summary: `deep_read（${target || "未指定"}）属于高成本 Swarm 精读流程，请先在透明窗或图书馆卡片确认后再执行。`,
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
    "唯一知识库出口工具（dsh-kb-loom）。支持入库(ingest)、查看图书馆台账(library)、精读提案(deep_read)、体检断链(lint)、证据检索(query)与人工裁定(arbitrate)。",
  parameters: {
    type: "object",
    required: ["action"],
    properties: {
      action: { type: "string", enum: ["ingest", "library", "deep_read", "lint", "query", "arbitrate"] },
      target: { type: "string", description: "文件名、slug、查询词或 run_id" },
      note: { type: "string", description: "补充备注或裁定 verdict（如 PASS/FIX_LATER/REJECT）" },
      content: { type: "string", description: "ingest 时的文本内容（可选）" },
    },
  },
  // Required by `dsh-tools` assertToolDefinition (v0.4.0-rc.1+)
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
    return `图书馆台账（共 ${res.total ?? lines.length} 条）：\n` + (lines.join("\n") || "（暂无匹配资料）");
  }
  if (res.summary) return res.summary;
  if (res.reply) return res.reply;
  return JSON.stringify(res);
}

export function apply(ctx, config = {}) {
  const baseUrl = config.baseUrl || DEFAULT_BASE_URL;
  const timeoutMs = Number(config.timeoutMs) > 0 ? Number(config.timeoutMs) : DEFAULT_TIMEOUT_MS;
  const disposers = [];

  // 1) Register native `/kb` slash command FIRST (isolated so tool errors never block commands)
  const registerKbCommand = (targetCtx) => {
    try {
      const commands = targetCtx?.get?.("commands") || targetCtx?.commands;
      if (!commands || typeof commands.register !== "function") return;
      const disposeCmd = commands.register({
        name: "kb",
        description: "dsh-kb-loom 唯一入口：/kb library | /kb query <问题> | /kb ingest <文件名> | /kb lint | /kb deep_read <slug>",
        input: { hint: "[library|query|ingest|lint|deep_read] [target]" },
        handler: async ({ rawInput = "", signal } = {}) => {
          if (signal?.aborted) signal.throwIfAborted();
          const parsed = parseKbCommand(`/kb ${String(rawInput || "").trim()}`);
          try {
            const res = await dispatchKbChief({ baseUrl, timeoutMs, ...parsed });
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
        execute: (args) => dispatchKbChief({ baseUrl, timeoutMs, ...(args || {}) }),
      });
      if (typeof disposeTool === "function") disposers.push(disposeTool);
    }
  } catch (err) {
    console.error("[karpathy-kb] failed to register kb_chief tool:", err?.message || err);
  }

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
