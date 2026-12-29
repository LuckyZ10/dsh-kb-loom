import { useCallback, useEffect, useRef, useState } from "react";
import { Activity, BookMarked, Bot, GitBranch, MessageSquare, ShieldCheck } from "lucide-react";
import { api, subscribeRunStream } from "./api";
import { hosted, ModelPicker } from "./host";
import { ChiefChat } from "./components/ChiefChat";
import { CourseView } from "./components/CourseView";
import { KnowledgeGraphView } from "./components/KnowledgeGraphView";
import { LibraryView } from "./components/LibraryView";
import { LivePipelineView } from "./components/LivePipelineView";
import { MiniProgressBar } from "./components/MiniProgressBar";
import { ProviderPopover } from "./components/ProviderPopover";
import { TeamDrawer } from "./components/TeamDrawer";
import { VaultPopover } from "./components/VaultPopover";
import type { BotStatus, ChatMessage, GraphResponse, LiveEvent, RunSummary } from "./types";

type ActiveTab = "chief" | "library" | "graph" | "trace" | "course";

function nowClock(): string {
  return new Date().toLocaleTimeString("zh-CN", { hour12: false });
}

export function App() {
  const [tab, setTab] = useState<ActiveTab>(hosted ? "library" : "chief");
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [doctorStatus, setDoctorStatus] = useState<string>("checking");
  const [runMode, setRunMode] = useState<string>("checking");
  const [appVersion, setAppVersion] = useState<string>("");
  const [activeProviderId, setActiveProviderId] = useState<string>("mock");
  const [pendingOpenNodeId, setPendingOpenNodeId] = useState<string | null>(null);
  const [courseSlug, setCourseSlug] = useState<string | null>(null);
  const [graph, setGraph] = useState<GraphResponse | null>(null);
  const [bots, setBots] = useState<BotStatus[]>([]);
  const [runs, setRuns] = useState<RunSummary[]>([]);
  const [activeRunId, setActiveRunId] = useState<string | null>(null);
  const [activePipeline, setActivePipeline] = useState<string>("");
  const [activeStatus, setActiveStatus] = useState<string>("idle");
  const [activeEvents, setActiveEvents] = useState<LiveEvent[]>([]);
  const [latestSlug, setLatestSlug] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [libraryRevision, refreshLibrary] = useState(0);
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: "welcome",
      sender: "chief",
      ts: nowClock(),
      text:
        "你好，我是 Chief 总管。当前连接的是独立隔离的知识库 Vault。\n" +
        "你可以直接拖拽 PDF/Markdown 到上方区域，或点击「一键导入示例 PDF」跑通 fast_ingest → deep_read (Swarm) → lint 完整闭环。",
    },
  ]);

  const unsubRef = useRef<(() => void) | null>(null);

  const refreshMetadata = useCallback(
    async (version?: string, domain?: string, includeRaw = false, includeAssets = false) => {
      try {
        const [g, t, r] = await Promise.all([
          api.getGraph(version, domain, includeRaw, includeAssets),
          api.getTeam(),
          api.listRuns(),
        ]);
        setGraph(g);
        setBots(t.bots);
        setRuns(r.runs);
      } catch {
        // backend may still be starting
      }
    },
    []
  );

  const refreshHealth = useCallback(() => {
    api
      .health()
      .then((h) => {
        setRunMode(h.mode || "mock");
        if (h.version) setAppVersion(h.version);
        setActiveProviderId(h.active_provider_id || "mock");
      })
      .catch(() => setRunMode("offline"));
  }, []);

  useEffect(() => {
    api
      .doctor()
      .then((d) => setDoctorStatus(d.overall))
      .catch(() => setDoctorStatus("offline"));
    refreshHealth();
    refreshMetadata();
  }, [refreshHealth, refreshMetadata]);

  const pushMsg = useCallback((msg: Omit<ChatMessage, "id" | "ts">) => {
    if (hosted) {
      if (msg.sender === "chief" && !msg.runId) setNotice(msg.text);
      return;
    }
    setMessages((prev) => [...prev, { ...msg, id: `${Date.now()}-${Math.random()}`, ts: nowClock() }]);
  }, []);

  const attachRun = useCallback(
    (runId: string, pipeline: string, slug?: string) => {
      unsubRef.current?.();
      setActiveRunId(runId);
      setActivePipeline(pipeline);
      setActiveStatus("running");
      setNotice("");
      refreshLibrary(v => v + 1);
      setActiveEvents([]);
      if (slug) setLatestSlug(slug);

      unsubRef.current = subscribeRunStream(
        runId,
        (ev) => {
          setActiveEvents((prev) => (prev.some((x) => x.seq === ev.seq) ? prev : [...prev, ev]));
          if (ev.type === "need_human") {
            setActiveStatus("waiting_human");
            pushMsg({
              sender: "chief",
              text: ev.callout || "管线发现异常，已暂停等待你的裁定：",
              runId,
              pipeline,
              needsHuman: { runId, evidence: ev.evidence },
            });
          } else if (ev.type === "run_end") {
            refreshLibrary(v => v + 1);
            setActiveStatus("done");
            const summary = (ev.extra?.summary as string) || ev.callout || "任务已完成。";
            const evSlug = (ev.extra?.slug as string) || slug;
            if (evSlug) setLatestSlug(evSlug);
            pushMsg({ sender: "chief", text: summary, runId, pipeline, slug: evSlug });
            refreshMetadata();
          } else if (ev.type === "error") {
            if (hosted) setNotice(ev.callout || "任务中断，请查看实时管线。");
            refreshLibrary(v => v + 1);
            setActiveStatus("error");
            pushMsg({ sender: "chief", text: ev.callout || "管线异常中断，可点击 Resume 续跑。", runId, pipeline });
            refreshMetadata();
          }
          api.getTeam().then((t) => setBots(t.bots)).catch(() => {});
        },
        () => {
          refreshMetadata();
        }
      );
    },
    [pushMsg, refreshMetadata]
  );

  // A command can start ingestion before this session's panel is mounted.
  useEffect(() => {
    if (!hosted) return;
    let disposed = false;
    const sync = async () => {
      try {
        const { runs: latest } = await api.listRuns();
        if (disposed || unsubRef.current && activeStatus === "running") return;
        const pending = latest.find(r => r.status === "running" || r.status === "waiting_human");
        if (pending && pending.run_id !== activeRunId) attachRun(pending.run_id, pending.pipeline);
        else refreshLibrary(v => v + 1);
      } catch { /* The health badge already reports a disconnected worker. */ }
    };
    if (!activeRunId) void sync();
    window.addEventListener("focus", sync);
    return () => { disposed = true; window.removeEventListener("focus", sync); };
  }, [activeRunId, activeStatus, attachRun]);
  useEffect(() => () => unsubRef.current?.(), []);

  const handleUploadFile = async (file: File) => {
    setBusy(true);
    pushMsg({ sender: "user", text: `上传资料：${file.name}` });
    try {
      const res = await api.uploadIngest(file);
      pushMsg({
        sender: "chief",
        text: `已接收并硬只读锁定 \`${res.rel_path}\`（slug: ${res.slug}），正在后台运行 fast_ingest 管线...`,
        runId: res.run_id,
        pipeline: "fast_ingest",
        slug: res.slug,
      });
      attachRun(res.run_id, "fast_ingest", res.slug);
    } catch (err) {
      pushMsg({ sender: "chief", text: `上传失败：${String(err)}` });
    } finally {
      setBusy(false);
    }
  };

  const handleDemoIngest = async () => {
    setBusy(true);
    pushMsg({ sender: "user", text: "一键导入示例 PDF（2026_prefix_cache_harness.pdf）" });
    try {
      const res = await api.demoIngestSample();
      pushMsg({
        sender: "chief",
        text: `示例 PDF 已入库（\`${res.rel_path}\`），启动 fast_ingest 管线，可在顶部展开实时管线观察。`,
        runId: res.run_id,
        pipeline: "fast_ingest",
        slug: res.slug,
      });
      attachRun(res.run_id, "fast_ingest", res.slug);
    } catch (err) {
      pushMsg({ sender: "chief", text: `示例导入失败：${String(err)}` });
    } finally {
      setBusy(false);
    }
  };

  const handleDeepRead = async (slug: string) => {
    setBusy(true);
    pushMsg({ sender: "user", text: `升级精读（deep_read Swarm + 动态专家）：${slug}` });
    try {
      const res = await api.startDeepRead(slug);
      pushMsg({
        sender: "chief",
        text: `已启动 deep_read 精读管线（${res.run_id}）：图闸门 → Swarm 并发池 → 动态只读专家 + R3∩R4 双盲 → FIFO 反哺。`,
        runId: res.run_id,
        pipeline: "deep_read",
        slug,
      });
      attachRun(res.run_id, "deep_read", slug);
      setTab("trace");
    } catch (err) {
      pushMsg({ sender: "chief", text: `启动精读失败：${String(err)}` });
    } finally {
      setBusy(false);
    }
  };

  const handleLint = async (forceConflict: boolean) => {
    setBusy(true);
    pushMsg({ sender: "user", text: "启动知识库 Lint 体检" });
    try {
      const res = await api.startLint(forceConflict);
      attachRun(res.run_id, "lint");
    } catch (err) {
      pushMsg({ sender: "chief", text: `Lint 启动失败：${String(err)}` });
    } finally {
      setBusy(false);
    }
  };

  const handleArbitrate = async (runId: string, decision: "approve" | "skip") => {
    try {
      await api.arbitrate(runId, decision, decision === "approve" ? "同意补建概念页并沉淀 Lesson" : "暂时跳过");
      setMessages((prev) =>
        prev.map((m) =>
          m.needsHuman?.runId === runId ? { ...m, needsHuman: { ...m.needsHuman, resolved: true } } : m
        )
      );
      setActiveStatus("running");
    } catch (err) {
      pushMsg({ sender: "chief", text: `裁定提交失败：${String(err)}` });
    }
  };

  const handleResume = async (runId: string) => {
    try {
      await api.resumeRun(runId);
      attachRun(runId, activePipeline || "deep_read", latestSlug || undefined);
    } catch (err) {
      pushMsg({ sender: "chief", text: `断点续跑失败：${String(err)}` });
    }
  };

  const handleSelectRun = async (runId: string) => {
    unsubRef.current?.();
    const res = await api.getRunEvents(runId);
    const meta = runs.find((r) => r.run_id === runId);
    setActiveRunId(runId);
    setActivePipeline(meta?.pipeline || res.events[0]?.pipeline || "run");
    setActiveStatus(meta?.status || "done");
    setActiveEvents(res.events);
    setTab("trace");
  };

  const handleSendChat = async (text: string) => {
    pushMsg({ sender: "user", text });
    try {
      const res = await api.chiefChat(text);
      pushMsg({ sender: "chief", text: res.reply, runId: res.triggered_run_id, pipeline: res.pipeline });
      if (res.triggered_run_id) {
        attachRun(res.triggered_run_id, res.pipeline || "lint");
      }
    } catch (err) {
      pushMsg({ sender: "chief", text: `Chief 暂不可用：${String(err)}` });
    }
  };

  return (
    <div className={hosted ? "app-shell hosted" : "app-shell"}>
      <header className="topbar">
        <div className="brand">
          <strong className="brand-title">KB Loom</strong>
          <span className="badge primary mono">v{appVersion}</span>
          {hosted ? <ModelPicker offline={runMode === "offline"} /> : <><span className={`badge ${doctorStatus === "ok" ? "success" : "warn"}`}>
            <ShieldCheck size={11} /> doctor: {doctorStatus}
          </span>
          <ProviderPopover
            runMode={runMode}
            activeProviderId={activeProviderId}
            onChanged={() => {
              refreshHealth();
              refreshMetadata();
            }}
          />
          <VaultPopover
            onSwitched={() => {
              refreshHealth();
              refreshMetadata();
            }}
          /></>}
        </div>

        <nav className="nav-tabs">
          {!hosted && <button className={`tab-btn ${tab === "chief" ? "active" : ""}`} onClick={() => setTab("chief")}>
            <MessageSquare size={14} /> Chief 主入口
          </button>}
          <button className={`tab-btn ${tab === "library" ? "active" : ""}`} onClick={() => setTab("library")}>
            <BookMarked size={14} /> 图书馆
          </button>
          <button
            className={`tab-btn ${tab === "graph" ? "active" : ""}`}
            onClick={() => {
              setTab("graph");
              refreshMetadata();
            }}
          >
            <GitBranch size={14} /> 知识图谱
          </button>
          <button className={`tab-btn ${tab === "trace" ? "active" : ""}`} onClick={() => setTab("trace")}>
            <Activity size={14} /> 实时管线
          </button>
        </nav>

        {!hosted && <button className={`btn sm ${drawerOpen ? "primary" : ""}`} onClick={() => setDrawerOpen((o) => !o)}>
          <Bot size={14} /> {drawerOpen ? "收起幕后团队" : "显示幕后团队 (6)"}
        </button>}
      </header>

      {notice && <div className="lib-toast" role="alert">{notice}
        <button className="btn sm" onClick={() => setNotice("")}>关闭</button></div>}
      <MiniProgressBar
        runId={activeRunId}
        pipeline={activePipeline}
        status={activeStatus}
        events={activeEvents}
        onOpenTrace={() => setTab("trace")}
        onResume={activeRunId ? () => handleResume(activeRunId) : undefined}
      />

      <TeamDrawer open={drawerOpen} bots={bots} onClose={() => setDrawerOpen(false)} />

      <div className="workspace-body">
        <main className="main-pane">
          {!hosted && tab === "chief" && (
            <ChiefChat
              messages={messages}
              runs={runs}
              graph={graph}
              latestSlug={latestSlug}
              busy={busy}
              onSendChat={handleSendChat}
              onUploadFile={handleUploadFile}
              onDemoIngest={handleDemoIngest}
              onTriggerDeepRead={handleDeepRead}
              onTriggerLint={handleLint}
              onArbitrate={handleArbitrate}
              onSelectRun={handleSelectRun}
            />
          )}
          {tab === "library" && (
            <LibraryView
              revision={libraryRevision}
              onReingest={(slug, runId) => attachRun(runId, "fast_ingest", slug)}
              onDeepRead={handleDeepRead}
              onUploadPrimary={handleUploadFile}
              onOpenNote={(noteId) => {
                setPendingOpenNodeId(noteId);
                setTab("graph");
                refreshMetadata();
              }}
              onOpenCourse={(slug) => {
                setCourseSlug(slug);
                setTab("course");
              }}
            />
          )}
          {tab === "course" && courseSlug && (
            <CourseView slug={courseSlug} onBack={() => setTab("library")} />
          )}
          {tab === "graph" && (
            <KnowledgeGraphView
              graph={graph}
              onRefresh={refreshMetadata}
              pendingOpenNodeId={pendingOpenNodeId}
              onPendingNodeHandled={() => setPendingOpenNodeId(null)}
            />
          )}
          {tab === "trace" && (
            <LivePipelineView
              runId={activeRunId}
              events={activeEvents}
              runs={runs}
              onSelectRun={handleSelectRun}
              onArbitrate={handleArbitrate}
              onResume={handleResume}
            />
          )}
        </main>
      </div>
    </div>
  );
}
