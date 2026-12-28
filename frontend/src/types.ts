export type EventType =
  | "run_start"
  | "step_start"
  | "step_progress"
  | "edge_emit"
  | "step_done"
  | "need_human"
  | "human_decision"
  | "error"
  | "run_end";

export type NodeStatus = "pending" | "running" | "done" | "waiting_human" | "error" | "skipped";

export interface EdgeEventPayload {
  id: string;
  source: string;
  target: string;
  label: string;
  order: number;
}

export interface EvidenceItem {
  kind: string;
  ref: string;
  excerpt: string;
}

export interface MetricsPayload {
  calls: number;
  in_tokens: number;
  cached_tokens: number;
  tool_ms: number;
}

export interface DeepDivePayload {
  title: string;
  summary: string;
  code: string;
}

export interface TopologyNode {
  id: string;
  label: string;
  sub: string;
  x: number;
  y: number;
  lane: string;
}

export interface TopologyEdge {
  id: string;
  source: string;
  target: string;
  label: string;
  order: number;
}

export interface LiveEvent {
  run_id: string;
  seq: number;
  ts: string;
  pipeline: string;
  type: EventType;
  node_id?: string | null;
  status?: NodeStatus | null;
  edge?: EdgeEventPayload | null;
  callout?: string | null;
  evidence: EvidenceItem[];
  metrics?: MetricsPayload | null;
  deep_dive?: DeepDivePayload | null;
  extra: Record<string, unknown>;
}

export interface FigureRef {
  id: string;
  url: string;
  caption: string;
  kind?: "figure" | "table";
  source_id?: string;
  source_page?: number | null;
}

export interface RawSourceRef {
  ref: string;
  locator: string;
  title?: string;
}

export interface RelatedNodeRef {
  id: string;
  title: string;
  category: string;
  status: string;
  direction: string;
}

export interface GraphNodeData {
  id: string;
  title: string;
  kind: string;
  category?: string;
  domain?: string;
  owner_bot?: string | null;
  status: string;
  degree?: number;
  meta: Record<string, unknown>;
}

export interface GraphEdgeData {
  source: string;
  target: string;
  rel: "wikilink" | "cite" | "image" | "owns" | "review";
  locator: string;
}

export interface GraphResponse {
  nodes: GraphNodeData[];
  edges: GraphEdgeData[];
  versions: string[];
  current_version?: string | null;
  diff_added_nodes: string[];
  diff_added_edges: string[];
  domains?: { id: string; count: number }[];
  categories?: { id: string; count: number }[];
  hidden_counts?: { raw?: number; assets?: number };
  active_domain?: string;
}

export interface NoteContentResponse {
  id: string;
  kind: string;
  content?: string;
  url?: string;
  figures?: FigureRef[];
  raw_sources?: RawSourceRef[];
  related?: RelatedNodeRef[];
}

export interface BotStatus {
  id: string;
  name: string;
  role: string;
  status: string;
  model: string;
  tier: string;
  skills: string[];
  last_action: string;
  logs: string[];
}

export interface RunSummary {
  run_id: string;
  pipeline: string;
  status: string;
  started_at?: string;
  progress_done?: number;
  progress_total?: number;
  current_step?: string;
  total_in_tokens?: number;
  total_cached_tokens?: number;
  summary?: string;
}

export interface ChatMessage {
  id: string;
  sender: "user" | "chief";
  text: string;
  ts: string;
  runId?: string;
  slug?: string;
  pipeline?: string;
  needsHuman?: {
    runId: string;
    evidence: EvidenceItem[];
    resolved?: boolean;
  };
}

export interface ProviderInfo {
  id: string;
  label: string;
  kind: "cloud" | "local";
  configured: boolean;
  key_source?: "runtime" | "env" | "local" | null;
  key_env: string | null;
  expected_key_envs: string[];
  base_url: string;
  models: string[];
  model_efforts?: Record<string, string[]>;
  models_source: "live" | "default" | "dsh-profile";
  reachable: boolean;
  error: string | null;
}

export interface BotRouteItem {
  bot_id: string;
  label: string;
  tier: "fast" | "strong" | "vision" | string;
  provider_id: string;
  model: string;
  reasoning_effort?: string;
}

export interface ProvidersResponse {
  mode: "live" | "mock";
  active_provider_id: string;
  active_models: {
    fast: string;
    strong: string;
    vision: string;
  };
  bot_routes?: BotRouteItem[];
  dsh_sync?: {
    ok: boolean;
    profile: string;
    providers_count: number;
    synced_models_count: number;
    unsupported: { key: string; display_name: string; api: string; models_count: number }[];
  };
  providers: ProviderInfo[];
}

export interface LibrarySupplement {
  filename: string;
  rel_path: string;
  size_bytes: number;
}

export interface LibraryItem {
  slug: string;
  title: string;
  kind: "paper" | "doc" | "code" | "note" | string;
  domain: string;
  status: "raw_only" | "fast" | "deep" | string;
  raw_rel_path: string;
  size_bytes: number;
  full_text_chars: number;
  included_chars: number;
  figures_count: number;
  references_status: string;
  references_lines_count: number;
  provider: string;
  supplements: LibrarySupplement[];
  linked_wiki_count: number;
  source_note_id: string | null;
  deep_note_id: string | null;
  updated_at: string;
}

export interface LibraryResponse {
  total: number;
  count: number;
  items: LibraryItem[];
  facets: {
    status: { id: string; count: number }[];
    domain: { id: string; count: number }[];
    kind: { id: string; count: number }[];
  };
}

export type FeedbackIssueType =
  | "question"
  | "title_wrong"
  | "domain_wrong"
  | "figure_broken"
  | "digest_short"
  | "missing_point"
  | "other";

export interface FeedbackEntry {
  id: string;
  ts: string;
  slug: string;
  note_id: string;
  issue_type: FeedbackIssueType | string;
  quote: string;
  message: string;
  answer: string;
  provider: string;
  status: "open" | "fixed" | string;
}

export interface CourseLessonMeta {
  id: string;
  tier: "L1" | "L2" | "L3" | "L4" | string;
  tier_label: string;
  title: string;
  summary: string;
  lesson_file: string;
  est_min: number;
}

export interface CourseCurriculum {
  slug: string;
  title: string;
  mode: "mock" | "live" | string;
  provider?: string;
  owner_skill: string;
  owner_bot: string;
  generated_at: string;
  lessons: CourseLessonMeta[];
  edges: { id: string; source: string; target: string }[];
}

export interface CourseResponse {
  exists: boolean;
  slug: string;
  curriculum?: CourseCurriculum;
  progress?: { completed: string[]; updated_at?: string };
  summary_md?: string;
  assets?: FigureRef[];
}
