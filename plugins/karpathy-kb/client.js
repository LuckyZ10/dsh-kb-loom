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
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
        cache: "no-store", signal: AbortSignal.timeout(40000),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "无法连接 KB Loom，请检查插件状态。");
      return data;
    }

    function Button({ toggleLoom }) {
      return h("button", { type: "button", title: "打开或收起 KB Loom", "aria-label": "KB Loom",
        onClick: toggleLoom, style: { ...control, display: "inline-flex", alignItems: "center", gap: 5,
          whiteSpace: "nowrap", height: 28, padding: "0 8px", fontSize: 12, fontWeight: 600 } },
        h("svg", { width: 17, height: 17, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor",
          strokeWidth: 1.8, strokeLinejoin: "round", "aria-hidden": true },
          h("path", { d: "M2 5q6 0 10 3 4-3 10-3v14q-6 0-10 3-4-3-10-3ZM12 8v14M12 1v4M10 3h4" })),
        "KB Loom");
    }

    function Settings() {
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
        h("small", null, "更换目录不会搬移文件。模型由当前 DSH 会话提供，消化论文会使用所选模型的额度。"),
        h("div", null, h("button", { type: "submit", style: primary, disabled: busy }, busy ? "保存中…" : "保存设置")),
        h("p", { role: "status" }, notice));
    }

    function Panel({ loomSession, sendLoom }) {
      const [info, setInfo] = useState(null);
      const [error, setError] = useState("");
      const [attempt, retry] = useState(0);
      const channel = useRef(null);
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
        };
        window.addEventListener("kb-loom:settings", changed);
        return () => {
          active = false;
          window.removeEventListener("kb-loom:settings", changed);
          channel.current?.close();
        };
      }, [loomSession, attempt]);
      if (!info) return h("div", { style: { padding: 26, lineHeight: 1.7 } },
        h("strong", null, "KB Loom"), h("p", { role: "status" }, error || "正在打开本地图书馆…"),
        error && h("button", { style: primary, onClick: () => retry(n => n + 1) }, "启动并打开"));
      function connect(event) {
        channel.current?.close();
        const { port1, port2 } = new MessageChannel();
        channel.current = port1;
        port1.onmessage = async ({ data }) => {
          if (data?.type !== "question" || typeof data.text !== "string" || !data.text.trim() || data.text.length > 12000) return;
          try {
            await sendLoom(data.text);
            port1.postMessage({ id: data.id, ok: true });
          } catch {
            port1.postMessage({ id: data.id, ok: false });
          }
        };
        event.currentTarget.contentWindow.postMessage({
          type: "kb-loom:init", ticket: info.ticket, model: info.model,
        }, info.baseUrl, [port2]);
      }
      return h("iframe", {
        title: "KB Loom", src: info.baseUrl + "/?dsh=1", onLoad: connect, referrerPolicy: "no-referrer",
        sandbox: "allow-scripts allow-same-origin allow-downloads allow-forms",
        style: { display: "block", border: "none", width: "100%", height: "100%", minHeight: 260 },
      });
    }

    function apply(ctx) {
      const slot = (name, options, View) => ctx.effect(() => ctx.slots.inject(name,
        () => ctx.slots.register({ name, ...options }, View)));
      ctx.effect(() => ctx.sidebarRightTabs.register({
        id, kind: id, title: () => "KB Loom", keepMounted: true,
      }));
      slot("plugins.bundle.config", { key: id }, Settings);
      slot("conversation.session.header.utilities", {
        id, order: 18, inject: () => ({
          toggleLoom() {
            const bar = ctx.sidebarRight, current = bar.active();
            if (current?.kind === id && bar.isExpanded()) bar.hide(current.id);
            else bar.openTab(id);
          },
        }),
      }, Button);
      slot("sidebar.right.pane.tab", {
        key: id, inject: sessionId => ({
          loomSession: sessionId,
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
