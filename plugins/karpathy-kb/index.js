/** Host half of the KB Loom bundle for DSH Desktop and Web. */
import { ManagedBackend, VERSION, selectedModel } from "./managed.js";

export const name = "karpathy-kb";
export const inject = ["tools", "commands", "connection"];

const DEFAULT_TIMEOUT_MS = 15000;
const VERDICT_TO_DECISION = {
  PASS: "approve", APPROVE: "approve", APPROVED: "approve",
  FIX_LATER: "skip", SKIP: "skip", REJECT: "reject", KEEP_A: "keep_a", KEEP_B: "keep_b",
};

/**
 * Deterministic parser for `/kb ...` hard-trigger commands.
 * Returns null if the message does not start with `/kb`.
 */
export function parseKbCommand(text) {
  const trimmed = String(text || "").trim();
  if (!/^\/kb(?:\s|$)/i.test(trimmed)) return null;
  const rest = trimmed.slice(3).trim();
  if (/^(status|状态)$/i.test(rest)) {
    return { action: "status", target: "", note: "" };
  }
  if (!rest) return { action: "status" };
  if (/^(lint|体检)$/i.test(rest)) {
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

export async function dispatchKbChief({ manager, sessionId = "", action, target = "", note = "", content = "" }) {
  if (action === "status") {
    const address = manager.worker?.baseUrl;
    return { ok: true, action, running: Boolean(address), version: VERSION,
      summary: address ? "KB Loom v" + VERSION + " · 运行中 · " + address : "KB Loom v" + VERSION + " · 待启动" };
  }
  if (action === "deep_read") {
    return { ok: true, action, needs_approval: true,
      summary: "请点击会话顶栏的 KB Loom，在图书馆确认精读 " + target + "。" };
  }
  const { baseUrl: root, ticket } = await manager.connect(sessionId);
  const timeoutMs = DEFAULT_TIMEOUT_MS;
  const reqJson = async (method, reqPath, body) => {
    const res = await fetchWithTimeout(
      `${root}${reqPath}`,
      {
        method,
        headers: { "X-KB-Session": ticket, ...(body !== undefined ? { "Content-Type": "application/json" } : {}) },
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
      if (/\.pdf$/i.test(filename)) throw new Error("请在 KB Loom 图书馆上传 PDF 文件。");
      const fileContent = content || `# ${filename}\n\n${note}`.trim();
      const fd = new FormData();
      fd.append("file", new Blob([fileContent], { type: "text/markdown" }), filename);
      const res = await fetchWithTimeout(`${root}/api/ingest`, { method: "POST", body: fd, headers: { "X-KB-Session": ticket } }, timeoutMs);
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
    case "arbitrate": {
      if (!target) throw new Error("arbitrate requires target=run_id");
      const norm = String(note || "").trim().toUpperCase();
      const decision = VERDICT_TO_DECISION[norm];
      if (!decision) throw new Error("需要明确裁定结果。");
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
  description: "KB Loom 知识库。library 查看资料台账，query 检索证据，status 状态，ingest 追加文本，lint 体检，deep_read 提案，arbitrate 仅按明确人工裁定执行。",
  parameters: {
    type: "object", required: ["action"], additionalProperties: false,
    properties: {
      action: { type: "string", enum: ["status","ingest","library","deep_read","lint","query","arbitrate"] },
      target: { type: "string", description: "文件名、slug、查询词或 run_id" },
      note: { type: "string", description: "备注或明确裁定 PASS/FIX_LATER/REJECT" },
      content: { type: "string", description: "入库的文本或裁定说明" },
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
  const defaults = {};
  if (config.vaultPath) defaults.vaultPath = config.vaultPath;
  if (config.port) defaults.port = config.port;
  if (config.autoStart === false) defaults.autoStart = false;
  const manager = new ManagedBackend(ctx, { defaults });
  ctx.effect(() => () => manager.stop());

  // Connection checks the owner principal for exact Fetch routes, including on Desktop.
  ctx.connection.fetch.register({
    path: "/api/kb-loom", methods: ["POST"], requestBody: "buffered",
    fetch: async request => {
      const json = (data, status = 200) => Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
      try {
        const { action, settings, sessionId } = await request.json();
        if (action === "settings") return json(manager.config);
        if (action === "save") {
          await manager.save(settings);
          return json(manager.config);
        }
        if (!["open", "start"].includes(action) || !sessionId || typeof sessionId !== "string") return json({}, 400);
        const info = await manager.connect(sessionId, action === "start" || manager.config.autoStart);
        let model = "";
        try { model = (await selectedModel(ctx, sessionId)).model; } catch { /* library remains accessible offline */ }
        return json({ ...info, model, version: VERSION });
      } catch (error) {
        const message = String(error?.message ?? "");
        return json({ error: /^(请选择|端口|KB Loom|请先|后端未|无法连接)/.test(message) ? message : "无法打开或保存 KB Loom，请检查插件设置。" }, 400);
      }
    },
  });

  function invoke(args, agent) {
    const { action, target, note, content } = args;
    return dispatchKbChief({ manager, sessionId: agent?.session?.id ?? agent?.id ?? "", action, target, note, content });
  }
  ctx.effect(() => ctx.commands.register({
    name: "kb", definitionId: "dsh-kb-loom/kb",
    description: "KB Loom · /kb library | query | ingest | lint | deep_read | status",
    input: { hint: "[library|query|ingest|lint|deep_read|status] [target]" },
    async handler({ rawInput = "", agent, signal } = {}) {
      signal?.throwIfAborted();
      try {
        const result = await invoke(parseKbCommand("/kb " + rawInput.trim()), agent);
        return { kind: "success", text: formatCommandResult(result) };
      } catch (err) {
        return { kind: "error", text: "KB Loom · " + err.message };
      }
    },
  }));
  ctx.effect(() => ctx.tools.register({
    ...KB_CHIEF_TOOL_SCHEMA,
    execute: (args, exec) => invoke(args, exec?.agent),
  }));
}
