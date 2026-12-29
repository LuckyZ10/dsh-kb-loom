import { useCallback, useEffect, useRef, useState } from "react";
import { hosted, downloadSource } from "../host";
import { BookMarked, BookOpen, ExternalLink, FilePlus2, FileText, FlaskConical, GraduationCap, MessageSquarePlus, RefreshCw, Search, Sparkles } from "lucide-react";
import { api } from "../api";
import type { LibraryItem, LibraryResponse } from "../types";

const STATUS_META: Record<string, { label: string; cls: string }> = {
  deep: { label: "长消化 · deep", cls: "success" },
  fast: { label: "短消化 · fast", cls: "primary" },
  raw_only: { label: "仅入库", cls: "warn" },
};

const KIND_LABEL: Record<string, string> = {
  paper: "论文 PDF",
  doc: "文档",
  code: "代码",
  note: "笔记",
};

function fmtBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

interface Props {
  revision: number;
  onReingest: (slug: string, runId: string) => void;
  onDeepRead: (slug: string) => void;
  onUploadPrimary: (file: File) => void;
  onOpenNote: (noteId: string) => void;
  onOpenCourse: (slug: string) => void;
}

export function LibraryView({ revision, onReingest, onDeepRead, onUploadPrimary, onOpenNote, onOpenCourse }: Props) {
  const [data, setData] = useState<LibraryResponse | null>(null);
  const [domain, setDomain] = useState("all");
  const [status, setStatus] = useState("all");
  const [kind, setKind] = useState("all");
  const [q, setQ] = useState("");
  const [loading, setLoading] = useState(false);
  const [toast, setToast] = useState("");
  const [fbSlug, setFbSlug] = useState<string | null>(null);
  const [fbText, setFbText] = useState("");
  const primaryInputRef = useRef<HTMLInputElement | null>(null);
  const supInputRef = useRef<HTMLInputElement | null>(null);
  const pendingSupSlugRef = useRef<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.getLibrary({ domain, status, kind, q });
      setData(res);
    } catch (err) {
      setToast(String(err));
    } finally {
      setLoading(false);
    }
  }, [domain, status, kind, q]);

  useEffect(() => {
    const t = setTimeout(load, 120);
    return () => clearTimeout(t);
  }, [load, revision]);

  const handleUploadSupplement = async (slug: string, file: File) => {
    try {
      const res = await api.uploadSupplement(slug, file);
      setToast(`已向「${slug}」追加补充材料：${res.filename}（主 PDF 未被修改），可点击「继续消化」更新知识页。`);
      await load();
    } catch (err) {
      setToast(`追加失败：${String(err)}`);
    }
  };

  const handleReingest = async (item: LibraryItem) => {
    try {
      const res = await api.reingestLibraryItem(item.slug);
      setToast(`已启动补充/重新粗读：${item.slug}（run_id: ${res.run_id}）`);
      onReingest(item.slug, res.run_id);
    } catch (err) {
      setToast(`触发失败：${String(err)}`);
    }
  };

  return (
    <div className="lib-wrap">
      <div className="lib-toolbar">
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <strong style={{ fontSize: 14, display: "inline-flex", alignItems: "center", gap: 6 }}>
            <BookMarked size={15} color="#2563eb" /> 图书馆 · 资料台账
          </strong>
          <span className="badge primary">总藏书 {data?.total ?? 0}</span>
          <span className="badge">当前匹配 {data?.count ?? 0}</span>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <input
            ref={primaryInputRef}
            type="file"
            accept=".pdf,.md,.txt,.py,.ts,.tsx,.js,.json,.doc,.docx"
            style={{ display: "none" }}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) onUploadPrimary(f);
              e.target.value = "";
            }}
          />
          <input
            ref={supInputRef}
            type="file"
            style={{ display: "none" }}
            onChange={(e) => {
              const f = e.target.files?.[0];
              const slug = pendingSupSlugRef.current;
              if (f && slug) handleUploadSupplement(slug, f);
              e.target.value = "";
            }}
          />
          <button className="btn primary sm" onClick={() => primaryInputRef.current?.click()}>
            <FilePlus2 size={13} /> 上传新资料入库
          </button>
          <button className="btn sm" onClick={load} disabled={loading}>
            <RefreshCw size={12} /> {loading ? "刷新中…" : "刷新"}
          </button>
        </div>
      </div>

      {/* Multi-facet filter bar */}
      <div className="lib-filters">
        <div className="lib-search-box">
          <Search size={13} color="#64748b" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="搜索标题、slug 或路径…"
          />
        </div>

        <div className="lib-facet-group">
          <span className="small-muted">消化状态：</span>
          <button className={`btn sm ${status === "all" ? "primary" : ""}`} onClick={() => setStatus("all")}>
            全部
          </button>
          {(data?.facets.status || []).map((f) => {
            const meta = STATUS_META[f.id] || { label: f.id, cls: "" };
            return (
              <button
                key={f.id}
                className={`btn sm ${status === f.id ? "primary" : ""}`}
                onClick={() => setStatus(f.id)}
              >
                {meta.label} ({f.count})
              </button>
            );
          })}
        </div>

        <div className="lib-facet-group">
          <span className="small-muted">领域：</span>
          <button className={`btn sm ${domain === "all" ? "primary" : ""}`} onClick={() => setDomain("all")}>
            全部领域
          </button>
          {(data?.facets.domain || []).map((f) => (
            <button
              key={f.id}
              className={`btn sm ${domain === f.id ? "primary" : ""}`}
              onClick={() => setDomain(f.id)}
            >
              {f.id === "incubating" ? `孵化池 (${f.count})` : `${f.id} (${f.count})`}
            </button>
          ))}
        </div>

        <div className="lib-facet-group">
          <span className="small-muted">类型：</span>
          <button className={`btn sm ${kind === "all" ? "primary" : ""}`} onClick={() => setKind("all")}>
            全部
          </button>
          {(data?.facets.kind || []).map((f) => (
            <button
              key={f.id}
              className={`btn sm ${kind === f.id ? "primary" : ""}`}
              onClick={() => setKind(f.id)}
            >
              {KIND_LABEL[f.id] || f.id} ({f.count})
            </button>
          ))}
        </div>
      </div>

      {toast && (
        <div className="lib-toast">
          <span>{toast}</span>
          <button className="btn sm" onClick={() => setToast("")}>知道了</button>
        </div>
      )}

      <div className="lib-body">
        {(data?.items || []).length === 0 ? (
          <div className="card small-muted" style={{ textAlign: "center", padding: 36 }}>
            当前筛选条件下没有匹配的资料。点击右上角「重置」或「上传新资料入库」。
          </div>
        ) : (
          <div className="lib-grid">
            {(data?.items || []).map((it) => {
              const st = STATUS_META[it.status] || { label: it.status, cls: "" };
              return (
                <div key={it.raw_rel_path} className="lib-card">
                  <div className="lib-card-head">
                    <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                      <span className={`badge ${st.cls}`}>{st.label}</span>
                      <span className="badge">{it.domain === "incubating" ? "孵化池" : it.domain}</span>
                      <span className="badge mono">{KIND_LABEL[it.kind] || it.kind}</span>
                      {it.provider && (
                        <span className={`badge ${it.provider === "live" ? "success" : "warn"}`}>
                          {it.provider === "live" ? "LLM: live" : it.provider}
                        </span>
                      )}
                    </div>
                    <span className="mono small-muted">{fmtBytes(it.size_bytes)}</span>
                  </div>

                  <div className="lib-card-title">{it.title}</div>
                  <div className="mono small-muted" style={{ fontSize: 10.5, wordBreak: "break-all" }}>
                    {it.raw_rel_path}
                  </div>

                  <div className="lib-metrics-row">
                    <span><FileText size={11} /> 全文 {it.full_text_chars.toLocaleString()} 字{it.included_chars > 0 ? `（喂入 ${it.included_chars.toLocaleString()}）` : ""}</span>
                    <span>🖼️ 图表 {it.figures_count}</span>
                    <span>📚 参考文献 {it.references_status === "ok" ? `${it.references_lines_count} 行` : it.references_status}</span>
                    <span>🔗 关联知识页 {it.linked_wiki_count}</span>
                    <span>📎 补充材料 {it.supplements.length}</span>
                  </div>

                  {it.supplements.length > 0 && (
                    <div className="lib-sup-list">
                      {it.supplements.map((s) => (
                        <span key={s.rel_path} className="badge mono" style={{ fontSize: 10 }}>
                          📎 {s.filename} ({fmtBytes(s.size_bytes)})
                        </span>
                      ))}
                    </div>
                  )}

                  <div className="lib-actions">
                    {hosted ? <button className="btn sm" onClick={() => downloadSource(it.raw_rel_path).catch(e => setToast(String(e)))}>
                      <ExternalLink size={12} /> 下载原文
                    </button> : <a
                      className="btn sm"
                      href={`/api/assets/file?id=${encodeURIComponent(it.raw_rel_path)}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      style={{ textDecoration: "none" }}
                    >
                      <ExternalLink size={12} /> 打开原文
                    </a>}
                    {it.source_note_id && (
                      <button className="btn primary sm" onClick={() => onOpenNote(it.source_note_id!)}>
                        <BookOpen size={12} /> 打开来源页
                      </button>
                    )}
                    {it.deep_note_id && (
                      <button className="btn sm" onClick={() => onOpenNote(it.deep_note_id!)}>
                        <Sparkles size={12} /> 打开精读页
                      </button>
                    )}
                    {it.kind === "paper" && (
                      <button className="btn sm" onClick={() => onOpenCourse(it.slug)}>
                        <GraduationCap size={12} /> 进入课程
                      </button>
                    )}
                    {it.kind === "paper" && (
                      <button
                        className="btn sm"
                        onClick={() => {
                          pendingSupSlugRef.current = it.slug;
                          supInputRef.current?.click();
                        }}
                      >
                        <FilePlus2 size={12} /> 追加补充材料
                      </button>
                    )}
                    <button className="btn sm" onClick={() => handleReingest(it)}>
                      <RefreshCw size={12} /> {it.supplements.length > 0 ? "合并补充继续消化" : "重新短消化"}
                    </button>
                    {it.kind === "paper" && (
                      <button className="btn success sm" onClick={() => onDeepRead(it.slug)}>
                        {it.status === "deep" ? <Sparkles size={12} /> : <FlaskConical size={12} />}
                        {it.status === "deep" ? "再次精读" : "升级长消化"}
                      </button>
                    )}
                    <button
                      className="btn sm"
                      onClick={() => {
                        setFbSlug((cur) => (cur === it.slug ? null : it.slug));
                        setFbText("");
                      }}
                    >
                      <MessageSquarePlus size={12} /> 反馈 @chief
                    </button>
                  </div>

                  {fbSlug === it.slug && (
                    <div style={{ display: "flex", gap: 6, marginTop: 4 }}>
                      <input
                        className="chat-input"
                        style={{ height: 30, fontSize: 12 }}
                        value={fbText}
                        onChange={(e) => setFbText(e.target.value)}
                        placeholder="写下消化问题（标题/切图/摘要/领域…），自动记入 feedback_log.jsonl"
                      />
                      <button
                        className="btn primary sm"
                        disabled={!fbText.trim()}
                        onClick={async () => {
                          const res = await api.createFeedback({
                            slug: it.slug,
                            note_id: it.source_note_id || "",
                            issue_type: "other",
                            message: fbText.trim(),
                          });
                          setToast(`已记录反馈 @chief（${res.entry.id}）→ lessons/workflow/feedback_log.jsonl`);
                          setFbSlug(null);
                          setFbText("");
                        }}
                      >
                        提交
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
