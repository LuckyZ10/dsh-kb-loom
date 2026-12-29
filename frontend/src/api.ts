import type { BotStatus, CourseResponse, FeedbackEntry, FeedbackIssueType, FigureRef, GraphResponse, LibraryResponse, LiveEvent, NoteContentResponse, ProvidersResponse, RunSummary } from "./types";

import { hosted, kbFetch } from "./host";

export interface CourseJob { state: "idle" | "running" | "done" | "error"; elapsed?: number; chars?: number; error?: string }

async function jsonFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await kbFetch(url, init);
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`${res.status} ${res.statusText}: ${body}`);
  }
  return res.json() as Promise<T>;
}

export const api = {
  health: () =>
    jsonFetch<{
      ok: boolean;
      version?: string;
      vault_path: string;
      mode: string;
      active_provider_id?: string;
      has_live_credentials?: boolean;
    }>("/api/health"),
  getVaultInfo: () =>
    jsonFetch<{
      vault_path: string;
      name: string;
      exists: boolean;
      file_count: number;
      size_bytes: number;
      relative_index: boolean;
    }>("/api/vault"),
  switchVault: (target_path: string, mode: "switch" | "migrate") =>
    jsonFetch<{
      ok: boolean;
      mode: string;
      old_vault_path: string;
      vault_path: string;
      name: string;
      copied_files: number;
      copied_bytes: number;
      backup_kept: boolean;
    }>("/api/vault/switch", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ target_path, mode }),
    }),
  getProviders: (probe = true) =>
    jsonFetch<ProvidersResponse>(`/api/providers?probe=${probe ? "true" : "false"}`),
  selectProvider: (payload: {
    provider_id: string;
    fast_model?: string;
    strong_model?: string;
    vision_model?: string;
  }) =>
    jsonFetch<{ ok: boolean; mode: string; active_provider_id: string }>("/api/providers/select", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),
  connectProvider: (payload: { provider_id: string; api_key: string; base_url?: string }) =>
    jsonFetch<{
      ok: boolean;
      provider_id: string;
      label: string;
      base_url: string;
      models: string[];
      models_source: string;
      reachable: boolean;
      warning?: string | null;
    }>("/api/providers/connect", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),
  disconnectProvider: (providerId: string) =>
    jsonFetch<{ ok: boolean; provider_id: string }>(`/api/providers/${encodeURIComponent(providerId)}`, {
      method: "DELETE",
    }),
  updateBotRoutes: (routes: Record<string, { provider_id: string; model: string; reasoning_effort?: string }>) =>
    jsonFetch<{ ok: boolean; mode: string }>("/api/providers/bot-routes", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ routes }),
    }),
  getLibrary: (filters?: { domain?: string; status?: string; kind?: string; q?: string }) => {
    const params = new URLSearchParams();
    if (filters?.domain && filters.domain !== "all") params.set("domain", filters.domain);
    if (filters?.status && filters.status !== "all") params.set("status", filters.status);
    if (filters?.kind && filters.kind !== "all") params.set("kind", filters.kind);
    if (filters?.q && filters.q.trim()) params.set("q", filters.q.trim());
    const qs = params.toString();
    return jsonFetch<LibraryResponse>(qs ? `/api/library?${qs}` : "/api/library");
  },
  uploadSupplement: async (slug: string, file: File) => {
    const fd = new FormData();
    fd.append("file", file);
    return jsonFetch<{ ok: boolean; slug: string; filename: string; rel_path: string }>(
      `/api/library/${encodeURIComponent(slug)}/supplements`,
      { method: "POST", body: fd }
    );
  },
  reingestLibraryItem: (slug: string) =>
    jsonFetch<{ ok: boolean; run_id: string; pipeline: string; slug: string }>(
      `/api/library/${encodeURIComponent(slug)}/reingest`,
      { method: "POST" }
    ),
  createFeedback: (payload: {
    slug?: string;
    note_id?: string;
    issue_type: FeedbackIssueType;
    quote?: string;
    message: string;
  }) =>
    jsonFetch<{ ok: boolean; entry: FeedbackEntry }>("/api/feedback", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),
  listFeedback: (status?: string, slug?: string) => {
    const params = new URLSearchParams();
    if (status && status !== "all") params.set("status", status);
    if (slug) params.set("slug", slug);
    const qs = params.toString();
    return jsonFetch<{ count: number; open_count: number; items: FeedbackEntry[] }>(
      qs ? `/api/feedback?${qs}` : "/api/feedback"
    );
  },
  resolveFeedback: (fbId: string, status: "open" | "fixed") =>
    jsonFetch<{ ok: boolean; entry: FeedbackEntry }>(`/api/feedback/${encodeURIComponent(fbId)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status }),
    }),
  getCourse: (slug: string) =>
    jsonFetch<CourseResponse>(`/api/library/${encodeURIComponent(slug)}/course`),
  courseStatus: (slug: string) =>
    jsonFetch<CourseJob>(`/api/library/${encodeURIComponent(slug)}/course/status`),
  startCourse: (slug: string) =>
    jsonFetch<CourseJob>(`/api/library/${encodeURIComponent(slug)}/course/generate?background=true`, { method: "POST" }),
  generateCourse: (slug: string) =>
    jsonFetch<CourseResponse>(`/api/library/${encodeURIComponent(slug)}/course/generate`, {
      method: "POST",
    }),
  getCourseLesson: (slug: string, lessonId: string) =>
    jsonFetch<{ slug: string; lesson_id: string; content: string; assets: FigureRef[] }>(
      `/api/library/${encodeURIComponent(slug)}/course/lessons/${encodeURIComponent(lessonId)}`
    ),
  updateCourseProgress: (slug: string, lessonId: string, completed: boolean) =>
    jsonFetch<{ ok: boolean; slug: string; progress: { completed: string[]; updated_at?: string } }>(
      `/api/library/${encodeURIComponent(slug)}/course/progress`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ lesson_id: lessonId, completed }),
      }
    ),
  doctor: () => jsonFetch<{ overall: string; checks: { name: string; status: string; detail: string }[] }>("/api/doctor"),
  getGraph: (version?: string, domain?: string, includeRaw = false, includeAssets = false) => {
    const params = new URLSearchParams();
    if (version) params.set("version", version);
    if (domain && domain !== "all") params.set("domain", domain);
    if (includeRaw) params.set("include_raw", "true");
    if (includeAssets) params.set("include_assets", "true");
    const qs = params.toString();
    return jsonFetch<GraphResponse>(qs ? `/api/graph?${qs}` : "/api/graph");
  },
  getPins: () => jsonFetch<Record<string, { x: number; y: number }>>("/api/graph/pins"),
  savePins: (positions: Record<string, { x: number; y: number }>) =>
    jsonFetch<Record<string, { x: number; y: number }>>("/api/graph/pins", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ positions }),
    }),
  getNoteContent: (id: string) =>
    jsonFetch<NoteContentResponse>(`/api/notes/content?id=${encodeURIComponent(id)}`),
  getTeam: () => jsonFetch<{ bots: BotStatus[] }>("/api/team"),
  listRuns: () => jsonFetch<{ runs: RunSummary[] }>("/api/runs"),
  getRunEvents: (runId: string) =>
    jsonFetch<{ run_id: string; count: number; events: LiveEvent[] }>(`/api/runs/${encodeURIComponent(runId)}/events`),
  uploadIngest: async (file: File) => {
    const fd = new FormData();
    fd.append("file", file);
    return jsonFetch<{ run_id: string; slug: string; rel_path: string; duplicate: boolean }>("/api/ingest", {
      method: "POST",
      body: fd,
    });
  },
  demoIngestSample: () =>
    jsonFetch<{ run_id: string; slug: string; rel_path: string; duplicate: boolean }>("/api/demo/ingest-sample", {
      method: "POST",
    }),
  startDeepRead: (slug: string) =>
    jsonFetch<{ run_id: string; pipeline: string; slug: string }>("/api/deep-read", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ slug }),
    }),
  startLint: (forceDemoConflict = false) =>
    jsonFetch<{ run_id: string; pipeline: string }>(
      `/api/lint?force_demo_conflict=${forceDemoConflict ? "true" : "false"}`,
      { method: "POST" }
    ),
  arbitrate: (runId: string, decision: "approve" | "skip", note: string, saveLesson = true) =>
    jsonFetch<{ run_id: string; accepted: boolean }>(`/api/runs/${encodeURIComponent(runId)}/arbitrate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ decision, note, save_lesson: saveLesson }),
    }),
  resumeRun: (runId: string) =>
    jsonFetch<{ run_id: string; resumed_from: string[] }>(`/api/runs/${encodeURIComponent(runId)}/resume`, {
      method: "POST",
    }),
  chiefChat: (message: string) =>
    jsonFetch<{ reply: string; triggered_run_id?: string; pipeline?: string }>("/api/chief/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message }),
    }),
};

export function subscribeRunStream(
  runId: string,
  onEvent: (ev: LiveEvent) => void,
  onDone?: () => void
): () => void {
  if (hosted) {
    // EventSource cannot attach the per-session header.
    const controller = new AbortController();
    void (async () => {
      const res = await kbFetch(`/api/runs/${encodeURIComponent(runId)}/stream`, { signal: controller.signal });
      if (!res.ok || !res.body) throw new Error("DSH 连接已失效");
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = "";
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        const frames = (buffer + value).split("\n\n");
        buffer = frames.pop() || "";
        for (const frame of frames) {
          const data = frame.split("\n").find(line => line.startsWith("data: "));
          if (data) onEvent(JSON.parse(data.slice(6)) as LiveEvent);
        }
      }
    })().catch(() => {}).finally(() => { if (!controller.signal.aborted) onDone?.(); });
    return () => controller.abort();
  }
  const es = new EventSource(`/api/runs/${encodeURIComponent(runId)}/stream`);
  const types = [
    "run_start",
    "step_start",
    "step_progress",
    "edge_emit",
    "step_done",
    "need_human",
    "human_decision",
    "error",
    "run_end",
  ];
  const handler = (msg: MessageEvent) => {
    try {
      const ev = JSON.parse(msg.data) as LiveEvent;
      onEvent(ev);
      if (ev.type === "run_end" || ev.type === "error") {
        es.close();
        onDone?.();
      }
    } catch {
      // ignore malformed frames
    }
  };
  for (const t of types) {
    es.addEventListener(t, handler as EventListener);
  }
  es.onerror = () => {
    es.close();
    onDone?.();
  };
  return () => es.close();
}
