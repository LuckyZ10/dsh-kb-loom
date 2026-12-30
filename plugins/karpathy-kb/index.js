/** Host half of the KB Loom bundle for DSH Desktop and Web. */
import { ManagedBackend, VERSION, selectedModel } from "./managed.js";
import { DesktopPdfs } from "./desktop-pdf.js";

export const name = "karpathy-kb";
export const inject = ["tools", "commands", "connection"];

const DEFAULT_TIMEOUT_MS = 15000;
const WORKBENCH = "右侧栏 → ＋ → KB Loom";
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
  if (/^(ingest|收|入库)(?:\s|@|$)/i.test(rest)) {
    return { action: "ingest", target: rest.replace(/^(ingest|收|入库)\s*/i, "").trim(), note: "" };
  }
  return { action: "query", target: rest, note: "" };
}

async function fetchWithTimeout(url, options = {}, timeoutMs = DEFAULT_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const signal = options.signal ? AbortSignal.any([controller.signal, options.signal]) : controller.signal;
    return await fetch(url, { ...options, signal });
  } catch (err) {
    if (err?.name === "AbortError") {
      throw new Error("工作台响应超时，请稍后重试。");
    }
    throw new Error("连接已断开，请从 DSH 右侧栏重新打开 KB Loom。");
  } finally {
    clearTimeout(timer);
  }
}

// Uploaded files use DSH's admitted FileBlocks, including on the web.
async function readUpload(ctx, blocks, signal) {
  if (blocks.length !== 1 || blocks[0].type !== "file")
    throw new Error("请一次附加一份 PDF、Markdown 或 TXT 文件。");
  const ref = blocks[0].attachment;
  if (!ref?.name || /[/\\\x00-\x1f]|^\.|credentials|api[_ -]?key|secret/i.test(ref.name) || !/\.(pdf|md|txt)$/i.test(ref.name))
    throw new Error("仅接受普通 PDF、Markdown 或 TXT 附件。");
  const store = ctx.get("attachments");
  if (!store?.readFileStream) throw new Error("当前宿主无法读取附件，请从 KB Loom 图书馆上传。");
  let size = 0;
  const chunks = [];
  try {
    for await (const bytes of store.readFileStream(ref, signal)) {
      signal?.throwIfAborted();
      size += bytes.byteLength;
      if (size > ref.bytes) throw new Error();
      chunks.push(Buffer.from(bytes));
    }
  } catch { throw new Error("附件未读完，请重新添加后发送。"); }
  if (!size || size !== ref.bytes) throw new Error("附件为空或不完整。");
  const pdf = /\.pdf$/i.test(ref.name);
  const blob = new Blob(chunks, { type: pdf ? "application/pdf" : "text/plain" });
  if (pdf && !(await blob.slice(0, 1024).text()).includes("%PDF-"))
    throw new Error("文件内容不是有效的 PDF。");
  return { name: ref.name, blob };
}

export async function dispatchKbChief({ manager, sessionId = "", action, target = "", note = "", content = "", upload, signal }) {
  if (action === "status") {
    const address = manager.worker?.baseUrl;
    const runtime = address ? { state: "ready", message: "运行中 · 端口 " + new URL(address).port }
      : await manager.runtime.inspect();
    const next = runtime.state === "ready" ? "点击小书灵打开工作台" :
      ["missing", "failed"].includes(runtime.state) ? "点击小书灵或前往插件设置，选择「准备独立环境」" : "";
    return { ok: true, action, running: Boolean(address), version: VERSION, runtime: runtime.state,
      summary: ["KB Loom v" + VERSION, runtime.message, next].filter(Boolean).join(" · ") };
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
        workbench: WORKBENCH,
        summary: `已启动体检任务 ${data.run_id}。进度见${WORKBENCH}。`,
      };
    }
    case "library": {
      const qs = target ? `?q=${encodeURIComponent(target)}` : "";
      const data = await reqJson("GET", `/api/library${qs}`);
      return {
        ok: true,
        action: "library",
        workbench: WORKBENCH,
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
      const filename = upload?.name ?? (target || "note.md");
      if (!upload && (/\.pdf$/i.test(filename) || (!content && !note && !target)))
        throw new Error("请在 /kb ingest 后附加 PDF 或输入一段笔记。");
      if (!upload && /[/\\]|^@/.test(filename)) throw new Error("无法按路径读取文件，请使用 DSH 的添加附件按钮。");
      const fd = new FormData();
      fd.append("file", upload?.blob ?? new Blob([content || note || target], { type: "text/markdown" }),
        upload || content || note ? filename : "note.md");
      signal?.throwIfAborted();
      const res = await fetchWithTimeout(`${root}/api/ingest`, { method: "POST", body: fd, signal,
        headers: { "X-KB-Session": ticket } }, upload ? 90000 : timeoutMs);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(`karpathy-kb HTTP ${res.status}: ${data.detail || data.error || res.statusText}`);
      }
      return {
        ok: true,
        action: "ingest",
        slug: data.slug,
        run_id: data.run_id,
        workbench: WORKBENCH,
        summary: `已启动入库（${data.slug} · ${data.run_id}）。进度见${WORKBENCH}。`,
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
      return { ok: true, action: "query", workbench: WORKBENCH, ...data };
    }
  }
}

export const KB_CHIEF_TOOL_SCHEMA = {
  name: "kb_chief",
  description: "KB Loom 知识库。status 自检版本和依赖，不打开知识库。library 查看资料台账，query 检索证据，ingest 追加文本，lint 体检，deep_read 提案，arbitrate 仅按明确人工裁定执行。",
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
      `图书馆共 ${res.total ?? lines.length} 条 · ${res.workbench}\n` +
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
  const desktopPdfs = new DesktopPdfs();
  ctx.effect(() => () => { desktopPdfs.clear(); manager.runtime.cancel.abort(); manager.stop(); });

  // Connection checks the owner principal for exact Fetch routes, including on Desktop.
  ctx.connection.fetch.register({
    path: "/api/kb-loom", methods: ["POST"], requestBody: "buffered",
    fetch: async request => {
      const json = (data, status = 200) => Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
      try {
        const { action, settings, sessionId, selection, reference } = await request.json();
        if (action === "confirm-file") return json({ matched: desktopPdfs.confirm(sessionId, reference) });
        if (action === "settings") return json(manager.config);
        if (action === "runtime") return json(await manager.runtime.inspect());
        if (action === "prepare-runtime") {
          // Restricted to an explicit owner UI request. No shell, model/tool
          // parameter, iframe message or third-party install URL is accepted.
          if (request.headers.get("X-KB-Loom-Setup") !== "confirm") return json({}, 403);
          const state = await manager.runtime.inspect();
          if (manager.worker || !["missing", "failed"].includes(state.state)) return json(state);
          return json(manager.runtime.prepare());
        }
        if (action === "save") {
          desktopPdfs.clear();
          await manager.save(settings);
          return json(manager.config);
        }
        if (!["open", "start", "model"].includes(action) || !sessionId || typeof sessionId !== "string") return json({}, 400);
        if (action === "model") return json({ pinned: await manager.setModel(sessionId, selection) });
        const info = await manager.connect(sessionId, action === "start" || manager.config.autoStart);
        let model = "";
        try { model = (await selectedModel(ctx, sessionId)).model; } catch { /* library remains accessible offline */ }
        return json({ ...info, model, pinned: manager.pins.get(sessionId) ?? null, version: VERSION });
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
    name: "kb", definitionId: "dsh-kb-loom/kb", recordInput: false,
    description: "KB Loom · /kb library | query | ingest | lint | deep_read | status",
    input: { hint: "library | ingest + 附件 | query 关键词 | lint | status", attachments: true },
    async handler({ rawInput = "", agent, signal, attachments = [] } = {}) {
      signal?.throwIfAborted();
      try {
        const args = parseKbCommand("/kb " + rawInput.trim());
        if (attachments.length && args.action !== "ingest")
          return { kind: "error", text: "附件仅供 /kb ingest 入库，请修改命令后再发送。" };
        const sessionId = agent?.session?.id ?? agent?.id ?? "";
        const isReference = args.action === "ingest" && args.target.startsWith("@");
        if (isReference && attachments.length) throw new Error("请一次仅选择一份 PDF。");
        const upload = isReference ? await desktopPdfs.take(sessionId, args.target, signal)
          : attachments.length ? await readUpload(ctx, attachments, signal) : undefined;
        signal?.throwIfAborted();
        const result = await dispatchKbChief({ manager, sessionId, ...args, upload, signal });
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
