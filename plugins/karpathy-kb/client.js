// DSH 0.4 browser module. React and the slot lifecycle belong to the host.
window.__ModuleLoader__.load({
  id: "dsh-kb-loom",
  factory: require => {
    const { createElement: h, useEffect, useRef, useState } = require("react");
    const id = "dsh-kb-loom";
    const control = {
      padding: "7px 12px", cursor: "pointer", border: "1px solid #8390a655", borderRadius: 9,
      color: "inherit", background: "transparent", font: "inherit",
    };
    const primary = { ...control, background: "#2456bd", color: "white", border: "none" };

    async function call(body) {
      const res = await fetch("/api/kb-loom", {
        method: "POST", headers: { "Content-Type": "application/json",
          ...(body.action === "prepare-runtime" ? { "X-KB-Loom-Setup": "confirm" } : {}) },
        body: JSON.stringify(body),
        cache: "no-store", signal: AbortSignal.timeout(40000),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "无法连接 KB Loom，请检查插件状态。");
      return data;
    }

    function BookIcon({ size = 24, className, outline = false, smiling = false }) {
      const ink = outline ? "currentColor" : "#142b54";
      const paper = outline ? "none" : "#fff8df";
      const stroke = outline ? 3.4 : 2.8;
      const line = (d, fill = "none") => h("path", { d, fill });
      const eye = x => smiling ? line("M" + (x - 2) + " 26q2-4 4 0") :
        h("ellipse", { cx: x, cy: 25, rx: 2.2, ry: 3.2, fill: ink, stroke: "none" });
      return h("svg", { width: size, height: size, className, viewBox: "0 0 60 60", fill: "none",
        stroke: ink, strokeWidth: stroke, strokeLinejoin: "round", strokeLinecap: "round", "aria-hidden": true },
        line("M12 34Q7 23 12 9l10 5q8-3 16 0l10-5q5 14 0 25", paper),
        eye(22), eye(38), line("M28 28q2 3 4 0"),
        line("M5 33q14-4 25 4 11-8 25-4l-2 18q-13-3-23 3-10-6-23-3Z", outline ? "none" : "#6495ff"),
        line("M30 38v15"), line("M12 39q5-1 11 2M37 41q5-3 11-2"),
        !outline && line("M23 5q6 0 7-4 1 4 7 4-6 1-7 6-1-5-7-6Z", "#65eed2"),
        !outline && line("M3 37q1-5 7-3 4 4-1 8-6 1-6-5Zm54 0q-1-5-7-3-4 4 1 8 6 1 6-5Z", paper));
    }

    function Button({ toggleLoom }) {
      return h("button", { type: "button", title: "小书灵 · 打开或收起 KB Loom", "aria-label": "KB Loom",
        onClick: toggleLoom, style: { ...control, display: "inline-grid", placeItems: "center",
          height: 30, width: 32, padding: 0, border: "none" } }, h(BookIcon, { outline: true, size: 25 }));
    }

    const petKey = "dsh-kb-loom/spirit-v1";
    function readPet() {
      try { return JSON.parse(localStorage.getItem(petKey)) || {}; } catch { return {}; }
    }
    function storePet(preferences) {
      try { localStorage.setItem(petKey, JSON.stringify(preferences)); } catch { /* in-memory only */ }
      window.dispatchEvent(new CustomEvent(petKey, { detail: preferences }));
    }
    function usePet() {
      const [pet, setPet] = useState(readPet);
      useEffect(() => {
        const change = e => setPet(e.detail);
        window.addEventListener(petKey, change);
        return () => window.removeEventListener(petKey, change);
      }, []);
      return pet;
    }
    const bounded = (x, y) => ({
      x: Math.max(6, Math.min(innerWidth - 58, Number.isFinite(x) ? x : innerWidth - 71)),
      y: Math.max(52, Math.min(innerHeight - 58, Number.isFinite(y) ? y : innerHeight - 174)),
    });

    function Spirit({ toggleLoom }) {
      const pet = usePet();
      const [pos, setPos] = useState(() => bounded(pet.x, pet.y));
      const [hover, setHover] = useState(false);
      const [dragging, setDragging] = useState(false);
      const [tip, setTip] = useState("");
      const pointer = useRef(null), moved = useRef(false), timer = useRef(null);
      useEffect(() => {
        const align = () => setPos(bounded(pet.x, pet.y));
        align();
        window.addEventListener("resize", align);
        return () => {
          window.removeEventListener("resize", align);
          clearTimeout(timer.current);
        };
      }, [pet]);
      if (pet.hidden) return null;
      const finish = e => {
        const origin = pointer.current;
        if (e.pointerId !== origin?.id) return;
        pointer.current = null;
        setDragging(false);
        if (moved.current) storePet({ ...pet, ...pos });
      };
      const label = "小书灵 · KB Loom";
      return h("button", {
        type: "button", "aria-label": "小书灵 · 打开或收起 KB Loom，可拖动",
        onPointerEnter: () => setHover(true), onPointerLeave: () => setHover(false),
        onPointerDown: e => {
          if (e.button !== 0 || !e.isPrimary) return;
          moved.current = false;
          pointer.current = { id: e.pointerId, x: e.clientX, y: e.clientY, pos };
          e.currentTarget.setPointerCapture(e.pointerId);
        },
        onPointerMove: e => {
          const origin = pointer.current;
          if (origin?.id !== e.pointerId) return;
          const dx = e.clientX - origin.x, dy = e.clientY - origin.y;
          if (!moved.current && Math.hypot(dx, dy) < 5) return;
          moved.current = true;
          setDragging(true);
          setTip("");
          setPos(bounded(origin.pos.x + dx, origin.pos.y + dy));
        },
        onPointerUp: finish, onPointerCancel: finish, onLostPointerCapture: finish,
        onClick: e => {
          if (moved.current && e.detail !== 0) return;
          clearTimeout(timer.current);
          setTip(toggleLoom() ? "" : "请先打开一个 DSH 会话");
          timer.current = setTimeout(() => setTip(""), 2600);
        },
        style: { position: "fixed", left: pos.x, top: pos.y, width: 52, height: 52, display: "grid",
          placeItems: "center", border: "none", padding: 0, borderRadius: 16, background: "none",
          filter: "drop-shadow(0 2px 1px #ffffffa0) drop-shadow(0 3px 6px #12264a40)",
          userSelect: "none", touchAction: "none", pointerEvents: "auto", cursor: dragging ? "grabbing" : "grab" },
      }, h(BookIcon, { size: 52, smiling: hover || dragging }),
      (tip || hover) && !dragging && h("span", { role: "status", style: {
        position: "absolute", ...(pos.x < innerWidth / 2 ? { left: 0 } : { right: 0 }),
        ...(pos.y > 85 ? { bottom: "100%" } : { top: "100%" }),
        pointerEvents: "none", whiteSpace: "nowrap", background: "#182944", color: "#fff",
        padding: "6px 10px", fontSize: 12, borderRadius: 10,
      } }, tip || label));
    }

    function RuntimeSetup({ onReady }) {
      const [state, setState] = useState({ state: "checking", message: "正在检查本机环境…" });
      const [attempt, setAttempt] = useState(0);
      useEffect(() => {
        let active = true, timer, working = false;
        async function update(action) {
          try {
            const status = await call({ action });
            if (!active) return;
            setState(status);
            if (status.state === "working") {
              working = true;
              timer = setTimeout(() => update("runtime"), 1250);
            } else if (status.state === "ready" && (working || attempt)) onReady?.();
          } catch {
            if (active) setState({ state: "offline", message: "无法获取运行状态，请重新打开此页。" });
          }
        }
        update(attempt ? "prepare-runtime" : "runtime");
        return () => { active = false; clearTimeout(timer); };
      }, [attempt]);
      const needsSetup = ["missing", "failed"].includes(state.state);
      return h("section", { style: { ...control, cursor: "default", display: "grid", gap: 8, lineHeight: 1.6 } },
        h("strong", null, "运行环境"),
        h("span", { role: "status" }, state.message),
        needsSetup && h("small", null, "使用 Python 3.11+ 在 ~/.kb-loom/runtime 中创建独立环境并从 PyPI 下载依赖。若缺少 Python，可由已安装的 uv 下载。两者均无时，请先安装其中一个并重启 DSH。"),
        needsSetup && h("button", { type: "button", style: { ...primary, justifySelf: "start" },
          onClick: () => {
            setState({ state: "checking", message: "正在准备…" });
            setAttempt(n => n + 1);
          } }, state.state === "failed" ? "重试准备独立环境" : "准备独立环境"));
    }

    function Settings() {
      const pet = usePet();
      const [values, setValues] = useState(null);
      const [notice, setNotice] = useState("");
      const [busy, setBusy] = useState(false);
      useEffect(() => { call({ action: "settings" }).then(setValues).catch(e => setNotice(e.message)); }, []);
      const field = (label, name, type) => h("label", { style: { display: "grid", gap: 6 } }, label,
        h("input", { style: { ...control, cursor: "text", minWidth: 0 }, type, required: true,
          value: values[name], onChange: e => setValues({ ...values, [name]: e.target.value }) }));
      const save = async e => {
        e.preventDefault();
        setBusy(true);
        try {
          setValues(await call({ action: "save", settings: { ...values, port: Number(values.port) } }));
          setNotice("已保存。重新打开工作台标签即可使用新配置。");
          window.dispatchEvent(new Event("kb-loom:settings"));
        } catch (error) { setNotice(error.message); }
        finally { setBusy(false); }
      };
      if (!values) return h("p", null, notice || "读取设置…");
      return h("form", { onSubmit: save, style: { display: "grid", gap: 16, padding: "16px 0", maxWidth: 580 } },
        field("知识库目录 · Vault", "vaultPath", "text"),
        field("首选端口（占用时自动选择空闲端口）", "port", "number"),
        h("label", null, h("input", { type: "checkbox", checked: values.autoStart,
          onChange: e => setValues({ ...values, autoStart: e.target.checked }) }), " 首次打开或调用工具时自动启动后端"),
        h("div", { style: { display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" } },
          h("label", null, h("input", { type: "checkbox", checked: !pet.hidden,
            onChange: e => storePet({ ...pet, hidden: !e.target.checked }) }), " 显示可拖动的小书灵"),
          h("button", { type: "button", style: control, onClick: () => storePet({}) }, "复位小书灵")),
        h("small", null, "更换目录不会搬移文件。模型由当前 DSH 会话提供，消化论文会使用所选模型的额度。"),
        h("div", null, h("button", { type: "submit", style: primary, disabled: busy }, busy ? "保存中…" : "保存设置")),
        notice && h("p", { role: "status" }, notice),
        h(RuntimeSetup));
    }

    function Panel({ loomSession, sendLoom, watchLoomModels }) {
      const [info, setInfo] = useState(null);
      const [error, setError] = useState("");
      const [attempt, retry] = useState(0);
      const channel = useRef(null);
      const unwatch = useRef(null);
      useEffect(() => {
        let active = true;
        setInfo(null);
        setError("");
        call({ action: attempt ? "start" : "open", sessionId: loomSession })
          .then(data => { if (active) setInfo(data); })
          .catch(err => { if (active) setError(err.message); });
        const changed = () => {
          active = false;
          setInfo(null);
          setError("配置已更新，请重新打开工作台。");
          channel.current?.close();
          unwatch.current?.();
        };
        window.addEventListener("kb-loom:settings", changed);
        return () => {
          active = false;
          window.removeEventListener("kb-loom:settings", changed);
          channel.current?.close();
          unwatch.current?.();
        };
      }, [loomSession, attempt]);
      if (!info) return h("div", { style: { padding: 26, lineHeight: 1.7 } },
        h("strong", null, "KB Loom"), h("p", { role: "status" }, error || "正在打开本地图书馆…"),
        error && h(RuntimeSetup, { onReady: () => retry(n => n + 1) }),
        error && h("button", { style: primary, onClick: () => retry(n => n + 1) }, "启动并打开"));
      function connect(event) {
        channel.current?.close();
        unwatch.current?.();
        const { port1, port2 } = new MessageChannel();
        channel.current = port1;
        port1.onmessage = async ({ data }) => {
          if (data?.type === "model") {
            try {
              const { pinned } = await call({ action: "model", sessionId: loomSession, selection: data.selection });
              port1.postMessage({ type: "model-saved", id: data.id, ok: true, pinned });
            } catch {
              port1.postMessage({ type: "model-saved", id: data.id, ok: false });
            }
            return;
          }
          if (data?.type !== "question" || typeof data.text !== "string" || !data.text.trim() || data.text.length > 12000) return;
          try {
            await sendLoom(data.text);
            port1.postMessage({ id: data.id, ok: true });
          } catch {
            port1.postMessage({ id: data.id, ok: false });
          }
        };
        event.currentTarget.contentWindow.postMessage({
          type: "kb-loom:init", ticket: info.ticket, model: info.model, pinned: info.pinned,
        }, info.baseUrl, [port2]);
        unwatch.current = watchLoomModels(snapshot => port1.postMessage({ type: "models", ...snapshot }));
      }
      return h("iframe", {
        title: "KB Loom", src: info.baseUrl + "/?dsh=1", onLoad: connect, referrerPolicy: "no-referrer",
        sandbox: "allow-scripts allow-same-origin allow-downloads allow-forms",
        style: { display: "block", border: "none", width: "100%", height: "100%", minHeight: 260 },
      });
    }

    // The editor keeps actual file chips in occurrences, unlike typed @paths.
    // Never act on an idle draft, even if it has a restored /kb command chip.
    function watchSubmission(input, sessionId) {
      let active = null;
      const changed = () => {
        const state = input.state.getSnapshot();
        if (state.phase !== "submitting" || state.claim?.name !== "kb") {
          active = null;
          return;
        }
        if (active || state.attachmentIds.length || state.occurrences.length !== 1) return;
        const file = state.occurrences[0];
        if (file.source !== "reference" || file.appearance !== "file" || file.invalid ||
            file.ref !== file.clipboardText || !/\.pdf"?$/i.test(file.ref) ||
            !/^\s*\/kb\s+(?:ingest|收|入库)\s*$/i.test(state.draft.slice(0, file.offset)) ||
            state.draft.slice(file.offset).trimEnd() !== file.ref) return;
        const flight = active = {};
        input.notify("info", "KB Loom 正在接收所选 PDF…");
        // The command RPC and the owner Fetch route have independent transports.
        // Only confirm an already waiting command, never cache permission for a future one.
        void (async () => {
          for (const delay of [0, 80, 160, 320, 640, 1000, 1200]) {
            await new Promise(resolve => setTimeout(resolve, delay));
            if (active !== flight) return;
            const result = await call({ action: "confirm-file", sessionId, reference: file.ref });
            if (result.matched) return;
          }
        })().catch(() => { /* The command times out with an actionable notice. */ });
      };
      const stop = input.state.subscribe(changed);
      return () => { active = null; stop(); };
    }

    function Submission({ loomInput, loomSession }) {
      useEffect(() => loomInput && watchSubmission(loomInput, loomSession), [loomInput, loomSession]);
      return null;
    }

    function apply(ctx) {
      const slot = (name, options, View) => ctx.effect(() => ctx.slots.inject(name,
        () => ctx.slots.register({ name, ...options }, View)));
      ctx.effect(() => ctx.sidebarRightTabs.register({
        id, kind: id, title: () => "KB Loom", keepMounted: true,
        guide: [{ id: "open", order: 35, title: () => "KB Loom",
          description: () => "图书馆、知识图谱与四层课程", icon: BookIcon }],
      }));
      slot("plugins.bundle.config", { key: id }, Settings);
      const sessionInput = sessionId => {
        const scope = ctx.sessions.scope(sessionId);
        return scope?.get("conversation")?.input?.for(scope);
      };
      slot("conversation.input.overlay", {
        id: id + ".submission", inject: sessionId => ({
          loomSession: sessionId, loomInput: sessionInput(sessionId),
        }),
      }, Submission);
      // Blank sessions hide the transcript until an ordinary chat turn arrives.
      ctx.on("command/executed", (sessionId, name, result) => {
        if (name !== "kb" || !result.text) return;
        const text = result.text.startsWith("已启动入库")
          ? "已启动入库。点击小书灵，在「实时管线」查看进度。"
          : result.text.split("\n")[0].slice(0, 240);
        sessionInput(sessionId)?.notify(result.kind === "error" ? "error" : "info", text);
      });
      function toggleLoom() {
        const bar = ctx.sidebarRight, current = bar.active();
        try {
          if (current?.kind === id && bar.isExpanded()) bar.hide(current.id);
          else bar.openTab(id);
          return true;
        } catch { return false; }
      }
      slot("shell.overlay", { id: id + ".spirit", inject: () => ({ toggleLoom }) }, Spirit);
      slot("conversation.session.header.utilities", {
        id, order: 18, inject: () => ({ toggleLoom }),
      }, Button);
      slot("sidebar.right.pane.tab", {
        key: id, inject: sessionId => ({
          loomSession: sessionId,
          watchLoomModels(report) {
            const directory = ctx.get("modelDirectories")?.directoryFor(sessionId);
            const store = directory?.store ?? ctx.sessions.binding(sessionId)?.session.projections.faceOf("modelSelection");
            if (!store) return;
            const update = () => {
              const state = store.getSnapshot();
              if (!state) return;
              const current = state.current ?? state.next ?? state.lastUsed;
              const groups = (state.groups || []).map(group => ({
                provider: group.id, name: group.name,
                models: group.models.map(model => ({ id: model.id, name: model.name })),
              }));
              report({ model: current?.model, groups });
            };
            update();
            return store.subscribe(update);
          },
          async sendLoom(text) {
            const conversation = ctx.sessions.scope(sessionId)?.get("conversation");
            if (!conversation) throw new Error("会话未激活");
            await conversation.send(text);
          },
        }),
      }, Panel);
    }
    return { inject: ["slots", "sessions", "sidebarRight", "sidebarRightTabs"], apply };
  },
});
