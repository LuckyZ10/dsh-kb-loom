import { useRef, useState } from "react";
import {
  FileUp,
  Layers,
  Microscope,
  Send,
  ShieldCheck,
  Sparkles,
  Stethoscope,
} from "lucide-react";
import type { ChatMessage, GraphResponse, RunSummary } from "../types";

interface Props {
  messages: ChatMessage[];
  runs: RunSummary[];
  graph: GraphResponse | null;
  latestSlug: string | null;
  busy: boolean;
  onSendChat: (text: string) => void;
  onUploadFile: (file: File) => void;
  onDemoIngest: () => void;
  onTriggerDeepRead: (slug: string) => void;
  onTriggerLint: (forceConflict: boolean) => void;
  onArbitrate: (runId: string, decision: "approve" | "skip") => void;
  onSelectRun: (runId: string) => void;
}

export function ChiefChat({
  messages,
  runs,
  graph,
  latestSlug,
  busy,
  onSendChat,
  onUploadFile,
  onDemoIngest,
  onTriggerDeepRead,
  onTriggerLint,
  onArbitrate,
  onSelectRun,
}: Props) {
  const [input, setInput] = useState("");
  const [dragging, setDragging] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const t = input.trim();
    if (!t) return;
    setInput("");
    onSendChat(t);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragging(false);
    const f = e.dataTransfer.files?.[0];
    if (f) onUploadFile(f);
  };

  return (
    <div className="chief-layout">
      <div className="chat-col">
        {/* Drag-and-drop Upload Bar */}
        <div
          className={`dropzone ${dragging ? "dragging" : ""}`}
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={handleDrop}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <FileUp size={18} color="#2563eb" />
            <div>
              <strong>拖拽 PDF / Markdown / 笔记到此处直接入库（raw/ 硬只读锁定）</strong>
              <div className="small-muted">或一键运行端到端示范链路：fast_ingest → deep_read (Swarm) → lint 裁定</div>
            </div>
          </div>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            <input
              ref={fileRef}
              type="file"
              accept=".pdf,.md,.txt,.py,.ts,.json"
              style={{ display: "none" }}
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) onUploadFile(f);
                e.target.value = "";
              }}
            />
            <button className="btn sm" onClick={() => fileRef.current?.click()} disabled={busy}>
              <FileUp size={13} /> 选择文件
            </button>
            <button className="btn sm primary" onClick={onDemoIngest} disabled={busy}>
              <Sparkles size={13} /> 一键导入示例 PDF
            </button>
            {latestSlug && (
              <button className="btn sm success" onClick={() => onTriggerDeepRead(latestSlug)} disabled={busy}>
                <Microscope size={13} /> 升级精读 deep_read
              </button>
            )}
            <button className="btn sm warn" onClick={() => onTriggerLint(true)} disabled={busy}>
              <Stethoscope size={13} /> 跑 Lint 体检
            </button>
          </div>
        </div>

        {/* Message Feed */}
        <div className="chat-feed">
          {messages.map((m) => (
            <div key={m.id} className={`msg-row ${m.sender}`}>
              <div className="small-muted" style={{ marginBottom: 3 }}>
                {m.sender === "chief" ? "Chief 总管" : "你"} · {m.ts}
              </div>
              <div className="msg-bubble">{m.text}</div>

              {m.runId && (
                <div style={{ display: "flex", gap: 6, marginTop: 6 }}>
                  <button className="btn sm" onClick={() => onSelectRun(m.runId!)}>
                    <Layers size={12} /> 查看管线轨迹 ({m.pipeline || "run"})
                  </button>
                  {m.slug && m.pipeline === "fast_ingest" && (
                    <button className="btn sm success" onClick={() => onTriggerDeepRead(m.slug!)}>
                      <Microscope size={12} /> 升级精读 ({m.slug})
                    </button>
                  )}
                </div>
              )}

              {m.needsHuman && !m.needsHuman.resolved && (
                <div className="evidence-card">
                  <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 6 }}>
                    <ShieldCheck size={14} color="#d97706" />
                    <strong>人工裁定门（need_human · 证据对比卡）</strong>
                  </div>
                  {m.needsHuman.evidence.map((ev, idx) => (
                    <div key={idx} className="mono" style={{ fontSize: 11, marginBottom: 4 }}>
                      • [{ev.kind}] {ev.ref} — {ev.excerpt}
                    </div>
                  ))}
                  <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
                    <button
                      className="btn sm success"
                      onClick={() => onArbitrate(m.needsHuman!.runId, "approve")}
                    >
                      批准补建概念页 + 沉淀 Lesson
                    </button>
                    <button
                      className="btn sm"
                      onClick={() => onArbitrate(m.needsHuman!.runId, "skip")}
                    >
                      暂跳过
                    </button>
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>

        {/* Input */}
        <form className="chat-input-bar" onSubmit={handleSubmit}>
          <input
            className="chat-input"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="向 Chief 提问（FTS5 检索当前 Vault），或输入「跑一次体检」..."
          />
          <button className="btn primary" type="submit" disabled={busy}>
            <Send size={14} /> 发送
          </button>
        </form>
      </div>

      {/* Right Summary Column */}
      <aside className="side-summary">
        <div className="card">
          <h3 className="card-title">
            <span>隔离测试 Vault 实时概览</span>
            <span className="badge success">安全隔离</span>
          </h3>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
            <div className="card" style={{ padding: 8 }}>
              <div className="small-muted">知识节点</div>
              <strong style={{ fontSize: 18 }}>{graph?.nodes.length ?? 0}</strong>
            </div>
            <div className="card" style={{ padding: 8 }}>
              <div className="small-muted">关系边</div>
              <strong style={{ fontSize: 18 }}>{graph?.edges.length ?? 0}</strong>
            </div>
            <div className="card" style={{ padding: 8 }}>
              <div className="small-muted">图谱快照</div>
              <strong style={{ fontSize: 18 }}>{graph?.versions.length ?? 0}</strong>
            </div>
            <div className="card" style={{ padding: 8 }}>
              <div className="small-muted">历史运行</div>
              <strong style={{ fontSize: 18 }}>{runs.length}</strong>
            </div>
          </div>
        </div>

        <div className="card" style={{ flex: 1, minHeight: 0, overflowY: "auto" }}>
          <h3 className="card-title">
            <span>最近管线运行（点选回放）</span>
            <span className="badge mono">events.jsonl</span>
          </h3>
          {runs.length === 0 ? (
            <div className="small-muted">尚无运行记录。点击上方「一键导入示例 PDF」启动首条链路。</div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {runs.slice(0, 10).map((r) => (
                <button
                  key={r.run_id}
                  className="btn"
                  style={{
                    flexDirection: "column",
                    alignItems: "flex-start",
                    gap: 3,
                    textAlign: "left",
                    width: "100%",
                  }}
                  onClick={() => onSelectRun(r.run_id)}
                >
                  <div style={{ display: "flex", width: "100%", justifyContent: "space-between", alignItems: "center" }}>
                    <span className="badge primary mono">{r.pipeline}</span>
                    <span className={`badge ${r.status === "done" ? "success" : r.status === "waiting_human" ? "warn" : ""}`}>
                      {r.status}
                    </span>
                  </div>
                  <span className="mono small-muted" style={{ fontSize: 10.5 }}>{r.run_id}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}
