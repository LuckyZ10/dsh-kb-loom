import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Background,
  Controls,
  Handle,
  Position,
  ReactFlow,
  type Edge,
  type Node,
  type NodeProps,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { ArrowLeft, BookOpen, CheckCircle2, Circle, GraduationCap, RefreshCw, Sparkles, X } from "lucide-react";
import { api, type CourseJob } from "../api";
import type { CourseLessonMeta, CourseResponse, FigureRef } from "../types";
import { MarkdownView } from "./KnowledgeGraphView";
import { hosted, PaperImage, sendQuestion } from "../host";

const TIER_COLORS: Record<string, string> = {
  L1: "#2563eb",
  L2: "#ea580c",
  L3: "#9333ea",
  L4: "#16a34a",
};

interface CourseNodeData extends Record<string, unknown> {
  lesson: CourseLessonMeta;
  completed: boolean;
  selected: boolean;
}

function LessonNode({ data }: NodeProps<Node<CourseNodeData>>) {
  const { lesson, completed, selected } = data;
  const color = TIER_COLORS[lesson.tier] || "#475569";
  return (
    <div
      className={`course-rf-node ${completed ? "is-done" : ""} ${selected ? "is-selected" : ""}`}
      style={{ borderColor: selected ? "#0f172a" : completed ? "#16a34a" : color }}
    >
      <Handle type="target" position={Position.Top} style={{ background: color }} />
      <div className="crn-top">
        <span className="crn-tier" style={{ background: `${color}18`, color }}>
          {lesson.tier_label}
        </span>
        {completed ? <CheckCircle2 size={14} color="#16a34a" /> : <Circle size={13} color="#94a3b8" />}
      </div>
      <div className="crn-title">{lesson.title}</div>
      <div className="crn-sub">{lesson.summary}</div>
      <div className="crn-foot">约 {lesson.est_min} min · {completed ? "已通关" : "点击学习"}</div>
      <Handle type="source" position={Position.Bottom} style={{ background: color }} />
    </div>
  );
}

const NODE_TYPES = { lesson: LessonNode };

interface Props {
  slug: string;
  onBack: () => void;
}

export function CourseView({ slug, onBack }: Props) {
  const [quote, setQuote] = useState("");
  const [question, setQuestion] = useState("");
  const [receipt, setReceipt] = useState("");
  const [sending, setSending] = useState(false);
  const [course, setCourse] = useState<CourseResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [job, setJob] = useState<CourseJob>({ state: "idle" });
  const lessonRequest = useRef(0);
  const [activeView, setActiveView] = useState<"summary" | string>("summary");
  const [lessonContent, setLessonContent] = useState<string>("");
  const [lightboxFig, setLightboxFig] = useState<FigureRef | null>(null);
  const [error, setError] = useState("");

  const loadCourse = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const res = await api.getCourse(slug);
      setCourse(res);
      if (res.exists && res.curriculum?.lessons?.length && activeView !== "summary") {
        const lres = await api.getCourseLesson(slug, activeView);
        setLessonContent(lres.content);
      }
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  }, [slug, activeView]);

  useEffect(() => {
    let active = true;
    void loadCourse();
    if (hosted) api.courseStatus(slug).then(status => {
      if (!active) return;
      setJob(status);
      if (status.state === "running") setGenerating(true);
      if (status.error) setError(status.error);
    }).catch(() => {});
    return () => { active = false; };
  }, [slug]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!hosted || !generating || job.state !== "running") return;
    let active = true;
    const poll = window.setTimeout(async () => {
      try {
        const status = await api.courseStatus(slug);
        if (!active) return;
        setJob(status);
        if (status.state !== "running") {
          setGenerating(false);
          if (status.state === "done") {
            setActiveView("summary");
            setQuote("");
            setLessonContent("");
            await loadCourse();
          } else setError(status.error || "任务已停止，请重新生成课程。");
        }
      } catch {
        if (active) {
          setGenerating(false);
          setError("暂时无法获取课程进度。请重新打开课程查看结果。");
        }
      }
    }, 1200);
    return () => { active = false; clearTimeout(poll); };
  }, [job, generating, slug, loadCourse]);

  const handleGenerate = async () => {
    setGenerating(true);
    setError("");
    if (hosted) {
      try { setJob(await api.startCourse(slug)); }
      catch (e) { setGenerating(false); setError(String(e)); }
      return;
    }
    try {
      const res = await api.generateCourse(slug);
      setCourse(res);
      setActiveView("summary");
      setLessonContent("");
    } catch (e) {
      setError(String(e));
    } finally {
      setGenerating(false);
    }
  };

  const openLesson = async (lessonId: string) => {
    const request = ++lessonRequest.current;
    setLessonContent("");
    setActiveView(lessonId);
    try {
      const res = await api.getCourseLesson(slug, lessonId);
      if (request === lessonRequest.current) setLessonContent(res.content);
    } catch (e) {
      setError(String(e));
    }
  };

  const completedList = course?.progress?.completed || [];
  const completedSet = useMemo(() => new Set(completedList), [completedList]);
  const lessons = course?.curriculum?.lessons || [];

  const toggleComplete = async (lessonId: string) => {
    const nextDone = !completedSet.has(lessonId);
    try {
      const res = await api.updateCourseProgress(slug, lessonId, nextDone);
      setCourse((prev) => (prev ? { ...prev, progress: res.progress } : prev));
    } catch (e) {
      setError(String(e));
    }
  };

  const rfNodes: Node<CourseNodeData>[] = useMemo(() => {
    return lessons.map((lesson, idx) => ({
      id: lesson.id,
      type: "lesson",
      position: { x: 40 + (idx % 2) * 32, y: 24 + idx * 138 },
      data: {
        lesson,
        completed: completedSet.has(lesson.id),
        selected: activeView === lesson.id,
      },
    }));
  }, [lessons, completedSet, activeView]);

  const rfEdges: Edge[] = useMemo(() => {
    return (course?.curriculum?.edges || []).map((e) => ({
      id: e.id,
      source: e.source,
      target: e.target,
      animated: completedSet.has(e.source) && !completedSet.has(e.target),
      style: {
        stroke: completedSet.has(e.source) ? "#16a34a" : "#94a3b8",
        strokeWidth: 2,
      },
    }));
  }, [course?.curriculum?.edges, completedSet]);

  const activeLessonMeta = lessons.find((l) => l.id === activeView) || null;
  useEffect(() => { setQuote(""); setReceipt(""); setQuestion(""); }, [activeView, slug]);
  const doneCount = lessons.filter((l) => completedSet.has(l.id)).length;

  return (
    <div className="course-wrap">
      <div className="course-topbar">
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <button className="btn sm" onClick={onBack}>
            <ArrowLeft size={13} /> 返回图书馆
          </button>
          <span className="badge primary">
            <GraduationCap size={12} /> paper-tutor 课程模式
          </span>
          <strong style={{ fontSize: 14 }}>{course?.curriculum?.title || slug}</strong>
          {course?.exists && (
            <>
              <span className={`badge ${doneCount === lessons.length && lessons.length > 0 ? "success" : ""}`}>
                通关进度 {doneCount} / {lessons.length}
              </span>
              <span className={`badge ${course.curriculum?.mode === "live" ? "success" : "warn"}`}>
                {course.curriculum?.mode === "live" ? "模型生成" : "基础课程"}
              </span>
            </>
          )}
        </div>
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          {course?.exists && (
            <button
              className={`btn sm ${activeView === "summary" ? "primary" : ""}`}
              onClick={() => setActiveView("summary")}
            >
              <BookOpen size={12} /> 一页速查 SUMMARY
            </button>
          )}
          <button className="btn primary sm" onClick={handleGenerate} disabled={generating}>
            {course?.exists ? <RefreshCw size={12} /> : <Sparkles size={12} />}
            {generating ? "生成中…" : course?.exists ? "重新生成课程" : "一键生成 4 层微课"}
          </button>
        </div>
      </div>

      {error && <div className="provider-feedback err" style={{ margin: "10px 18px 0" }}>{error}</div>}
      {hosted && generating && <div className="course-job" role="status">
        <progress aria-label="课程生成中" />
        <span>{job.chars ? `已收到 ${job.chars} 个输出字符` : "正在等待 DSH 模型输出"} · {job.elapsed ?? 0} 秒</span>
        <small>可先返回图书馆，稍后再打开本课程查看进度。</small>
      </div>}

      {loading ? (
        <div className="card small-muted" style={{ margin: 24, textAlign: "center", padding: 40 }}>
          正在读取课程数据…
        </div>
      ) : !course?.exists ? (
        <div className="course-empty card">
          <GraduationCap size={36} color="#2563eb" />
          <h2 style={{ margin: "8px 0 4px", fontSize: 18 }}>用四节微课读懂这篇论文</h2>
          <div className="small-muted" style={{ maxWidth: 520, lineHeight: 1.65 }}>
            从背景和机制读到实验证据，再判断结论的适用范围。每节带自测题，另附一页速查。
            {hosted && " 生成课程会使用上方选定的 DSH 模型。"}
          </div>
          <button className="btn primary" style={{ marginTop: 14 }} onClick={handleGenerate} disabled={generating}>
            <Sparkles size={14} /> {generating ? "正在生成…" : "一键生成 4 层微课"}
          </button>
        </div>
      ) : (
        <div className="course-body">
          {hosted && <nav className="lesson-switch" aria-label="切换课程章节">
            {lessons.map((lesson, i) => <button key={lesson.id} title={lesson.title}
              aria-pressed={activeView === lesson.id} onClick={() => openLesson(lesson.id)}>
              {completedSet.has(lesson.id) ? "✓" : lesson.tier} {["背景", "机制", "证据", "迁移"][i]}
            </button>)}
          </nav>}
          <div className="course-dag-pane">
            <ReactFlow
              nodes={rfNodes}
              edges={rfEdges}
              nodeTypes={NODE_TYPES}
              fitView
              onNodeClick={(_, node) => openLesson(node.id)}
              nodesDraggable={false}
              nodesConnectable={false}
            >
              <Background gap={18} color="#e2e8f0" />
              <Controls showInteractive={false} />
            </ReactFlow>
          </div>

          <div className="course-reader-pane" onMouseUp={e => {
            if (!(e.target as HTMLElement).closest(".course-reader-card")) return;
            const selection = window.getSelection()?.toString().trim();
            if (selection) setQuote(selection.slice(0, 3200));
          }}>
            {hosted && <form className="course-question" onSubmit={async e => {
              e.preventDefault();
              if (!question.trim() || sending) return;
              setSending(true);
              setReceipt("");
              try {
                const context = activeView === "summary" ? course.summary_md : lessonContent;
                await sendQuestion((course.curriculum?.title || slug) + " / " + activeView, quote || context || "", question, quote ? context : "");
                setReceipt("已发送到当前 DSH 会话。");
                setQuestion("");
                setQuote("");
              } catch (err) { setReceipt(String(err)); }
              finally { setSending(false); }
            }}>
              {quote && <button type="button" className="btn sm" onClick={() => setQuote("")}>清除选段 · {quote.slice(0, 18)}… ×</button>}
              <input aria-label="课程提问" value={question} placeholder={quote ? "针对选段提问" : "针对本节提问"}
                onChange={e => setQuestion(e.target.value)} maxLength={2800} />
              <button className="btn sm primary" disabled={!question.trim() || sending}>{sending ? "发送中…" : "问 DSH"}</button>
              {receipt && <span role="status">{receipt}</span>}
            </form>}
            {activeView === "summary" ? (
              <div className="course-reader-card">
                <MarkdownView
                  content={course.summary_md || ""}
                  figures={course.assets}
                  onWikilinkClick={() => {}}
                  onImageClick={setLightboxFig}
                />
              </div>
            ) : (
              <div className="course-reader-card">
                {activeLessonMeta && (
                  <div className="course-lesson-bar">
                    <span className="badge primary">{activeLessonMeta.tier_label}</span>
                    <button
                      className={`btn sm ${completedSet.has(activeLessonMeta.id) ? "success" : "primary"}`}
                      onClick={() => toggleComplete(activeLessonMeta.id)}
                    >
                      <CheckCircle2 size={13} />
                      {completedSet.has(activeLessonMeta.id) ? "已通关（点击取消）" : "标记本节已通关"}
                    </button>
                  </div>
                )}
                <MarkdownView
                  content={lessonContent}
                  figures={course.assets}
                  onWikilinkClick={() => {}}
                  onImageClick={setLightboxFig}
                />
              </div>
            )}
          </div>
        </div>
      )}

      {lightboxFig && (
        <div className="fig-lightbox" onClick={() => setLightboxFig(null)}>
          <div className="fig-lightbox-inner" onClick={(e) => e.stopPropagation()}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12 }}>
              <strong style={{ fontSize: 13.5 }}>
                {lightboxFig.source_page ? `#p${lightboxFig.source_page} · ` : ""}
                {lightboxFig.caption}
              </strong>
              <button className="btn sm" onClick={() => setLightboxFig(null)}>
                <X size={13} /> 关闭
              </button>
            </div>
            <PaperImage src={lightboxFig.url} alt={lightboxFig.caption} />
            <div className="mono small-muted">{lightboxFig.id}</div>
          </div>
        </div>
      )}
    </div>
  );
}
