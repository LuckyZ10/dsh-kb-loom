import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { hosted, PaperImage, sendQuestion } from "../host";
import {
  forceCollide,
  forceLink,
  forceManyBody,
  forceSimulation,
  forceX,
  forceY,
  type Simulation,
  type SimulationLinkDatum,
  type SimulationNodeDatum,
} from "d3-force";
import {
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  GitCompare,
  History,
  Image as ImageIcon,
  Layers,
  Maximize2,
  MessageSquarePlus,
  Pin,
  RefreshCw,
  Search,
  Send,
  SlidersHorizontal,
  Sparkles,
  Table2,
  X,
} from "lucide-react";
import { api } from "../api";
import type { FeedbackEntry, FeedbackIssueType, FigureRef, GraphNodeData, GraphResponse, NoteContentResponse } from "../types";

/**
 * Default category colors inspired by Obsidian dark graph palettes,
 * brightened for dark cosmic legibility.
 */
const CATEGORY_COLORS: Record<string, string> = {
  concepts: "#e06c65",
  algorithms: "#60d926",
  applications: "#4f7cff",
  equipment: "#d8c92c",
  defects: "#818cf8",
  doping: "#f0955a",
  queries: "#a3e635",
  processing: "#22d3ee",
  characterization: "#c084fc",
  growth: "#34d399",
  materials: "#f472b6",
  comparisons: "#fbbf24",
  topics: "#38bdf8",
  datasets: "#94a3b8",
  entities: "#cbd5e1",
  sources: "#64748b",
  lessons: "#2dd4bf",
  raw: "#60a5fa",
  assets: "#fb923c",
};

const CATEGORY_LABELS: Record<string, string> = {
  concepts: "概念 concepts",
  algorithms: "算法 algorithms",
  applications: "应用 applications",
  equipment: "设备 equipment",
  defects: "缺陷 defects",
  doping: "掺杂 doping",
  processing: "工艺 processing",
  characterization: "表征 characterization",
  growth: "生长 growth",
  materials: "材料 materials",
  datasets: "数据 datasets",
  comparisons: "对比 comparisons",
  topics: "专题 topics",
  queries: "问答 queries",
  entities: "实体 entities",
  sources: "来源摘要 sources",
  lessons: "进化 lessons",
  raw: "原始文件 raw",
  assets: "图表附件 assets",
};

function categoryColor(cat: string): string {
  const key = cat.toLowerCase();
  if (CATEGORY_COLORS[key]) return CATEGORY_COLORS[key];
  let hash = 0;
  for (let i = 0; i < key.length; i++) hash = (hash * 31 + key.charCodeAt(i)) | 0;
  const hue = Math.abs(hash) % 360;
  return `hsl(${hue}, 68%, 64%)`;
}

function nodeRadius(degree: number): number {
  return Math.min(22, Math.max(6, 5.5 + Math.sqrt(Math.max(0, degree)) * 3.8));
}

function shortLabel(title: string, maxLen = 24): string {
  const clean = title.trim();
  return clean.length > maxLen ? `${clean.slice(0, maxLen - 1)}…` : clean;
}

interface ForceNode extends SimulationNodeDatum {
  id: string;
  data: GraphNodeData;
  cat: string;
  degree: number;
  r: number;
  color: string;
  isNew: boolean;
  isPinned: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
}

interface ForceLink extends SimulationLinkDatum<ForceNode> {
  source: ForceNode | string;
  target: ForceNode | string;
  rel: string;
  isNew: boolean;
}

interface PhysicsParams {
  nodeSize: number;       // Maps to Obsidian nodeSizeMultiplier (0.5 - 2.2)
  lineSize: number;       // Maps to Obsidian lineSizeMultiplier (0.5 - 2.5)
  centerStrength: number; // Maps to Obsidian centerStrength (forceX/Y)
  repelStrength: number;  // Maps to Obsidian repelStrength (forceManyBody)
  linkDistance: number;   // Maps to Obsidian linkDistance
  linkStrength: number;   // Maps to Obsidian linkStrength
  pinOnDrag: boolean;     // false = Obsidian live elastic; true = save pinned coordinates
}

const DEFAULT_PHYSICS: PhysicsParams = {
  nodeSize: 1.0,
  lineSize: 1.0,
  centerStrength: 0.055,
  repelStrength: 580,
  linkDistance: 138,
  linkStrength: 0.65,
  pinOnDrag: false,
};

function stripFrontmatter(raw: string): string {
  if (!raw.startsWith("---\n") && !raw.startsWith("---\r\n")) return raw;
  const normalized = raw.replace(/\r\n/g, "\n");
  const end = normalized.indexOf("\n---\n", 4);
  return end === -1 ? raw : normalized.slice(end + 5);
}

const FEEDBACK_TYPES: { id: FeedbackIssueType; label: string }[] = [
  { id: "question", label: hosted ? "问 DSH" : "提问 @chief" },
  { id: "title_wrong", label: "标题错" },
  { id: "domain_wrong", label: "领域错" },
  { id: "figure_broken", label: "切图碎/缺" },
  { id: "digest_short", label: "摘要短" },
  { id: "missing_point", label: "漏重点" },
  { id: "other", label: "其他" },
];

interface MarkdownViewProps {
  content: string;
  compact?: boolean;
  figures?: FigureRef[];
  onWikilinkClick: (target: string) => void;
  onImageClick: (fig: FigureRef) => void;
}

function findAssetRef(
  figures: FigureRef[] | undefined,
  kind: "figure" | "table",
  num: number
): FigureRef | null {
  if (!figures || figures.length === 0) return null;
  const pad = String(num).padStart(2, "0");
  if (kind === "table") {
    return (
      figures.find((f) => new RegExp(`tbl[_\\-]0*${num}\\.(?:jpg|jpeg|png|webp)$`, "i").test(f.id)) ||
      figures.find((f) => new RegExp(`tbl[_\\-]${pad}(?:[^0-9]|$)`, "i").test(f.id)) ||
      figures.find((f) => new RegExp(`^Table\\s+0*${num}\\b`, "i").test(f.caption)) ||
      null
    );
  }
  return (
    figures.find((f) => new RegExp(`fig[_\\-]0*${num}\\.(?:jpg|jpeg|png|webp)$`, "i").test(f.id)) ||
    figures.find((f) => new RegExp(`fig[_\\-]${pad}(?:[^0-9]|$)`, "i").test(f.id)) ||
    figures.find((f) => new RegExp(`^Figure\\s+0*${num}\\b`, "i").test(f.caption)) ||
    null
  );
}

function FigRefChip({
  label,
  fig,
  kind = "figure",
  onClick,
}: {
  label: string;
  fig: FigureRef;
  kind?: "figure" | "table";
  onClick: (f: FigureRef) => void;
}) {
  const [hover, setHover] = useState(false);
  return (
    <span
      className="md-fig-ref-wrap"
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
    >
      <button
        type="button"
        className={`md-fig-ref ${kind === "table" ? "is-table" : ""}`}
        onClick={(e) => {
          e.stopPropagation();
          onClick(fig);
        }}
        title={`点击放大 ${label}`}
      >
        {kind === "table" ? <Table2 size={11} /> : <ImageIcon size={11} />}
        <span>{label}</span>
      </button>
      {hover && (
        <span className="md-fig-popover">
          <PaperImage src={fig.url} alt={fig.caption || label} />
          <span className="md-fig-popover-cap">
            {fig.source_page ? `#p${fig.source_page} · ` : ""}
            {fig.caption || label}
          </span>
        </span>
      )}
    </span>
  );
}

function renderInline(
  text: string,
  keyPrefix: string,
  onWikilinkClick: (target: string) => void,
  figures?: FigureRef[],
  onImageClick?: (fig: FigureRef) => void
): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  const tokenRe = /(\[\[[^\]]+\]\]|\*\*[^*]+\*\*|`[^`]+`|\b(Figure|Fig\.?|Table)\s+(\d+))/gi;
  let last = 0;
  let m: RegExpExecArray | null;
  let idx = 0;
  while ((m = tokenRe.exec(text)) !== null) {
    if (m.index > last) nodes.push(text.slice(last, m.index));
    const tok = m[0];
    if (tok.startsWith("[[") && tok.endsWith("]]")) {
      const inner = tok.slice(2, -2);
      const [rawTarget, alias] = inner.split("|");
      const target = rawTarget.split("#")[0].trim();
      const label = (alias || target).trim();
      nodes.push(
        <button
          key={`${keyPrefix}-wl-${idx++}`}
          className="md-wikilink"
          onClick={() => onWikilinkClick(target)}
          title={`跳转到 [[${target}]]`}
        >
          {label}
        </button>
      );
    } else if (tok.startsWith("**") && tok.endsWith("**")) {
      nodes.push(<strong key={`${keyPrefix}-b-${idx++}`}>{renderInline(tok.slice(2, -2), keyPrefix + "-bold", onWikilinkClick, figures, onImageClick)}</strong>);
    } else if (tok.startsWith("`") && tok.endsWith("`")) {
      nodes.push(<code key={`${keyPrefix}-c-${idx++}`}>{tok.slice(1, -1)}</code>);
    } else if (m[2] && m[3] && onImageClick) {
      const refKind: "figure" | "table" = m[2].toLowerCase().startsWith("table") ? "table" : "figure";
      const matchedFig = findAssetRef(figures, refKind, Number(m[3]));
      if (matchedFig) {
        nodes.push(
          <FigRefChip
            key={`${keyPrefix}-fr-${idx++}`}
            label={tok}
            fig={matchedFig}
            kind={refKind}
            onClick={onImageClick}
          />
        );
      } else {
        nodes.push(tok);
      }
    } else {
      nodes.push(tok);
    }
    last = m.index + tok.length;
  }
  if (last < text.length) nodes.push(text.slice(last));
  return nodes;
}

export function MarkdownView({ content, compact = false, figures, onWikilinkClick, onImageClick }: MarkdownViewProps) {
  const body = stripFrontmatter(content);
  const lines = body.replace(/\r\n/g, "\n").split("\n");
  const blocks: React.ReactNode[] = [];
  let listItems: React.ReactNode[] = [];
  const flushList = (key: string) => {
    if (listItems.length > 0) {
      blocks.push(<ul key={key}>{listItems}</ul>);
      listItems = [];
    }
  };

  let skipThrough = -1;
  const cells = (s: string) => s.trim().replace(/^\||\|$/g, "").split(/(?<!\\)\|/).map(c => c.trim().replace(/\\\|/g, "|"));
  lines.forEach((rawLine, i) => {
    if (i <= skipThrough) return;
    const line = rawLine.trim();
    if (line.includes("|") && lines[i + 1]?.includes("|") && cells(lines[i + 1]).every(c => /^:?-{3,}:?$/.test(c))) {
      flushList(`ul-${i}`);
      let end = i + 2;
      while (end < lines.length && lines[end].includes("|")) end++;
      skipThrough = end - 1;
      const row = (s: string, key: number, Cell: "th" | "td") =>
        <tr key={key}>{cells(s).map((c, j) => <Cell key={j}>{renderInline(c, `t-${i}-${key}-${j}`, onWikilinkClick, figures, onImageClick)}</Cell>)}</tr>;
      blocks.push(<div key={`table-${i}`} className="paper-table"><table><thead>{row(line, i, "th")}</thead>
        <tbody>{lines.slice(i + 2, end).map((s, j) => row(s, j, "td"))}</tbody></table></div>);
      return;
    }
    if (!line) {
      flushList(`ul-${i}`);
      return;
    }
    const imgMatch = line.match(/^!\[([^\]]*)\]\(([^)]+)\)$/);
    if (imgMatch) {
      flushList(`ul-${i}`);
      const alt = imgMatch[1] || "证据图表";
      let path = imgMatch[2].trim().replace(/^\.\//, "");
      while (path.startsWith("../")) path = path.slice(3);
      const url = path.startsWith("http") || path.startsWith("/") ? path : `/api/assets/file?id=${encodeURIComponent(path)}`;
      blocks.push(
        <figure key={`fig-${i}`} className="md-inline-fig">
          <PaperImage
            src={url}
            alt={alt}
            loading="lazy"
            onClick={() => onImageClick({ id: path, url, caption: alt })}
          />
          <figcaption>{alt}</figcaption>
        </figure>
      );
      return;
    }
    if (line.startsWith("### ")) {
      flushList(`ul-${i}`);
      blocks.push(<h3 key={`h3-${i}`}>{renderInline(line.slice(4), `h3-${i}`, onWikilinkClick, figures, onImageClick)}</h3>);
    } else if (line.startsWith("## ")) {
      flushList(`ul-${i}`);
      blocks.push(<h2 key={`h2-${i}`}>{renderInline(line.slice(3), `h2-${i}`, onWikilinkClick, figures, onImageClick)}</h2>);
    } else if (line.startsWith("# ")) {
      flushList(`ul-${i}`);
      if (!compact) blocks.push(<h1 key={`h1-${i}`}>{renderInline(line.slice(2), `h1-${i}`, onWikilinkClick, figures, onImageClick)}</h1>);
    } else if (line.startsWith("- ") || line.startsWith("* ")) {
      listItems.push(<li key={`li-${i}`}>{renderInline(line.slice(2), `li-${i}`, onWikilinkClick, figures, onImageClick)}</li>);
    } else {
      flushList(`ul-${i}`);
      blocks.push(<p key={`p-${i}`}>{renderInline(line, `p-${i}`, onWikilinkClick, figures, onImageClick)}</p>);
    }
  });
  flushList("ul-end");
  return <div className={`md-body ${compact ? "compact" : ""}`}>{blocks}</div>;
}

interface Props {
  graph: GraphResponse | null;
  onRefresh: (version?: string, domain?: string, includeRaw?: boolean, includeAssets?: boolean) => void;
  pendingOpenNodeId?: string | null;
  onPendingNodeHandled?: () => void;
}

export function KnowledgeGraphView({ graph, onRefresh, pendingOpenNodeId, onPendingNodeHandled }: Props) {
  const [pins, setPins] = useState<Record<string, { x: number; y: number }>>({});
  const [selectedVersion, setSelectedVersion] = useState<string>("");
  const [selectedDomain, setSelectedDomain] = useState<string>("all");
  const [showRawAndAssets, setShowRawAndAssets] = useState<boolean>(false);
  const [hideSources, setHideSources] = useState<boolean>(false);
  const [activeCategories, setActiveCategories] = useState<string[]>([]);
  const [searchTerm, setSearchTerm] = useState<string>("");
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [preview, setPreview] = useState<NoteContentResponse | null>(null);
  const [lightboxFig, setLightboxFig] = useState<FigureRef | null>(null);
  const [readerOpen, setReaderOpen] = useState<boolean>(false);
  const [showOtherPaperFigs, setShowOtherPaperFigs] = useState<boolean>(false);
  const [showForcesPanel, setShowForcesPanel] = useState<boolean>(false);
  const [physics, setPhysics] = useState<PhysicsParams>(DEFAULT_PHYSICS);
  const [simActive, setSimActive] = useState<boolean>(true);
  // Annotation, instant selection popover & inline composer card (v0.1.14)
  const [selectedQuote, setSelectedQuote] = useState<string>("");
  const [selPopover, setSelPopover] = useState<{ top: number; left: number; below?: boolean } | null>(null);
  const [popoverExpanded, setPopoverExpanded] = useState<boolean>(false);
  const [fbOpen, setFbOpen] = useState<boolean>(false);
  const [fbType, setFbType] = useState<FeedbackIssueType>("question");
  const [fbMsg, setFbMsg] = useState<string>("");
  const [fbBusy, setFbBusy] = useState<boolean>(false);
  const [fbResult, setFbResult] = useState<FeedbackEntry | null>(null);
  const [receipt, setReceipt] = useState("");
  const [summaryOpen, setSummaryOpen] = useState<boolean>(false);
  const [paperInteractions, setPaperInteractions] = useState<FeedbackEntry[]>([]);
  const [reingestNotice, setReingestNotice] = useState<string>("");
  const [reingestBusy, setReingestBusy] = useState<boolean>(false);

  const modalRef = useRef<HTMLDivElement | null>(null);
  const fbInputRef = useRef<HTMLInputElement | null>(null);

  const wrapRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const simRef = useRef<Simulation<ForceNode, ForceLink> | null>(null);
  const nodesRef = useRef<ForceNode[]>([]);
  const linksRef = useRef<ForceLink[]>([]);
  const adjacencyRef = useRef<Map<string, Set<string>>>(new Map());
  const camRef = useRef<{ x: number; y: number; k: number }>({ x: 0, y: 0, k: 0.88 });
  const hoveredRef = useRef<string | null>(null);
  const rafRef = useRef<number | null>(null);
  const physicsRef = useRef<PhysicsParams>(physics);
  const pinsRef = useRef<Record<string, { x: number; y: number }>>(pins);
  const uiRef = useRef<{
    selectedId: string | null;
    searchLower: string;
  }>({ selectedId: null, searchLower: "" });
  const dragRef = useRef<{
    mode: "none" | "pan" | "node";
    node: ForceNode | null;
    startClientX: number;
    startClientY: number;
    startCamX: number;
    startCamY: number;
    moved: boolean;
  }>({
    mode: "none",
    node: null,
    startClientX: 0,
    startClientY: 0,
    startCamX: 0,
    startCamY: 0,
    moved: false,
  });

  useEffect(() => {
    api.getPins().then(setPins).catch(() => {});
  }, []);

  useEffect(() => {
    physicsRef.current = physics;
  }, [physics]);

  useEffect(() => {
    pinsRef.current = pins;
  }, [pins]);

  useEffect(() => {
    uiRef.current = {
      selectedId: selectedNodeId,
      searchLower: searchTerm.trim().toLowerCase(),
    };
  }, [selectedNodeId, searchTerm]);

  // Base nodes (before category chip filter) so Legend always keeps all category chips clickable
  const baseNodes = useMemo(() => {
    if (!graph) return [];
    return graph.nodes.filter((n) => {
      const cat = (n.category || n.kind || "").toLowerCase();
      if (hideSources && cat === "sources" && !showRawAndAssets) return false;
      return true;
    });
  }, [graph, hideSources, showRawAndAssets]);

  // True subgraph filtering: category multi-select genuinely removes unmatched nodes & links
  // so d3-force re-links & re-lays out ONLY the filtered constellation (like Obsidian graph filter)
  const visibleNodes = useMemo(() => {
    if (activeCategories.length === 0) return baseNodes;
    const allowed = new Set(activeCategories);
    return baseNodes.filter((n) => {
      const cat = (n.category || n.kind || "").toLowerCase();
      return allowed.has(cat);
    });
  }, [baseNodes, activeCategories]);

  // Clear selection if current node was filtered out by domain/category switch
  useEffect(() => {
    if (selectedNodeId && !visibleNodes.some((n) => n.id === selectedNodeId)) {
      setSelectedNodeId(null);
      setReaderOpen(false);
    }
  }, [visibleNodes, selectedNodeId]);

  const visibleNodeMap = useMemo(() => {
    const m = new Map<string, GraphNodeData>();
    visibleNodes.forEach((n) => m.set(n.id, n));
    return m;
  }, [visibleNodes]);

  const visibleEdges = useMemo(() => {
    if (!graph) return [];
    return graph.edges.filter((e) => visibleNodeMap.has(e.source) && visibleNodeMap.has(e.target));
  }, [graph, visibleNodeMap]);

  const degreeMap = useMemo(() => {
    const d: Record<string, number> = {};
    visibleNodes.forEach((n) => {
      d[n.id] = 0;
    });
    visibleEdges.forEach((e) => {
      if (d[e.source] !== undefined) d[e.source] += 1;
      if (d[e.target] !== undefined) d[e.target] += 1;
    });
    return d;
  }, [visibleNodes, visibleEdges]);

  const categories = useMemo(() => {
    const counts: Record<string, number> = {};
    baseNodes.forEach((n) => {
      const cat = (n.category || n.kind || "note").toLowerCase();
      counts[cat] = (counts[cat] || 0) + 1;
    });
    return Object.entries(counts)
      .map(([id, count]) => ({ id, count }))
      .sort((a, b) => b.count - a.count || a.id.localeCompare(b.id));
  }, [baseNodes]);

  const selectedNode = useMemo(
    () => (selectedNodeId ? visibleNodeMap.get(selectedNodeId) || null : null),
    [selectedNodeId, visibleNodeMap]
  );

  // Load markdown + grounding figures + related links when selecting a node
  useEffect(() => {
    if (!selectedNode || selectedNode.status === "dangling") {
      setPreview(null);
      return;
    }
    let alive = true;
    api
      .getNoteContent(selectedNode.id)
      .then((res) => {
        if (alive) setPreview(res);
      })
      .catch(() => {
        if (alive) setPreview(null);
      });
    return () => {
      alive = false;
    };
  }, [selectedNode]);

  // -------------------------------------------------------------------------
  // High-DPI HTML5 Canvas Renderer (zero React re-renders per physics frame)
  // -------------------------------------------------------------------------
  const draw = useCallback(() => {
    rafRef.current = null;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = canvas.width / dpr;
    const height = canvas.height / dpr;
    if (width <= 0 || height <= 0) return;

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Dark cosmic Obsidian radial background
    const bgGrad = ctx.createRadialGradient(
      width * 0.5,
      height * 0.46,
      10,
      width * 0.5,
      height * 0.5,
      Math.max(width, height) * 0.72
    );
    bgGrad.addColorStop(0, "#25272d");
    bgGrad.addColorStop(0.68, "#1a1b1f");
    bgGrad.addColorStop(1, "#131417");
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, width, height);

    const { x: camX, y: camY, k } = camRef.current;
    const { selectedId, searchLower } = uiRef.current;
    const hoverId = hoveredRef.current;
    const focusId = hoverId || selectedId;
    const adj = adjacencyRef.current;
    const focusSet = focusId
      ? new Set<string>([focusId, ...(adj.get(focusId) ?? [])])
      : null;

    // Transform to world space (origin at canvas center)
    ctx.translate(width / 2 + camX, height / 2 + camY);
    ctx.scale(k, k);

    const nodes = nodesRef.current;
    const links = linksRef.current;
    const sizeScale = physicsRef.current.nodeSize;
    const lineScale = physicsRef.current.lineSize;

    // 1. Draw links
    for (const l of links) {
      const a = l.source as ForceNode;
      const b = l.target as ForceNode;
      if (!a || !b || typeof a === "string" || typeof b === "string") continue;

      const focusHit = focusId !== null && (a.id === focusId || b.id === focusId);
      const searchHit =
        !searchLower ||
        a.data.title.toLowerCase().includes(searchLower) ||
        b.data.title.toLowerCase().includes(searchLower) ||
        a.cat.includes(searchLower) ||
        b.cat.includes(searchLower);

      let alpha = l.isNew ? 0.78 : 0.34;
      if (focusId !== null) alpha = focusHit ? 0.92 : 0.06;
      else if (!searchHit) alpha = 0.06;

      ctx.beginPath();
      if (l.isNew) ctx.setLineDash([6 / k, 4 / k]);
      else if (l.rel === "image") ctx.setLineDash([3 / k, 3 / k]);
      else ctx.setLineDash([]);

      ctx.strokeStyle = l.isNew
        ? "#4ade80"
        : focusHit
          ? "#e5e7eb"
          : l.rel === "image"
            ? "#fb923c"
            : l.rel === "cite"
              ? "#60a5fa"
              : "#94a3b8";
      ctx.globalAlpha = alpha;
      ctx.lineWidth = ((focusHit ? 1.8 : l.isNew ? 1.6 : 1.0) * lineScale) / Math.max(0.55, Math.min(1.4, k));
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }
    ctx.setLineDash([]);

    // 2. Draw circular planet nodes
    for (const n of nodes) {
      const isSelected = n.id === selectedId;
      const isHovered = n.id === hoverId;
      const inFocus = focusSet ? focusSet.has(n.id) : true;
      const searchMatch =
        !searchLower ||
        n.data.title.toLowerCase().includes(searchLower) ||
        n.id.toLowerCase().includes(searchLower) ||
        n.cat.includes(searchLower);
      const dimmed = (focusSet !== null && !inFocus) || !searchMatch;
      const r = (isSelected || isHovered ? n.r + 2 : n.r) * sizeScale;

      ctx.globalAlpha = dimmed ? 0.14 : 1;

      // Soft ambient glow for hubs / hovered / selected nodes
      if (!dimmed && (n.degree >= 5 || isHovered || isSelected)) {
        const g = ctx.createRadialGradient(n.x, n.y, r * 0.4, n.x, n.y, r * 2.5);
        g.addColorStop(0, `${n.color}66`);
        g.addColorStop(1, `${n.color}00`);
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(n.x, n.y, r * 2.5, 0, Math.PI * 2);
        ctx.fill();
      }

      // Diff +NEW ring
      if (n.isNew) {
        ctx.beginPath();
        ctx.setLineDash([4 / k, 3 / k]);
        ctx.strokeStyle = "#4ade80";
        ctx.lineWidth = 1.6 / Math.max(0.6, k);
        ctx.arc(n.x, n.y, r + 5.5, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      // Pinned or selected ring
      if (isSelected) {
        ctx.beginPath();
        ctx.strokeStyle = "#f8fafc";
        ctx.lineWidth = 2.2 / Math.max(0.6, k);
        ctx.arc(n.x, n.y, r + 4.5, 0, Math.PI * 2);
        ctx.stroke();
      } else if (n.isPinned && n.fx !== undefined && n.fx !== null) {
        ctx.beginPath();
        ctx.strokeStyle = "#93c5fd";
        ctx.lineWidth = 1.2 / Math.max(0.6, k);
        ctx.arc(n.x, n.y, r + 3, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Node fill circle
      ctx.beginPath();
      ctx.arc(n.x, n.y, r, 0, Math.PI * 2);
      if (n.data.status === "dangling") {
        ctx.fillStyle = "rgba(245, 158, 11, 0.22)";
        ctx.fill();
        ctx.setLineDash([3 / k, 2.5 / k]);
        ctx.strokeStyle = "#fbbf24";
        ctx.lineWidth = 1.6 / Math.max(0.6, k);
        ctx.stroke();
        ctx.setLineDash([]);
      } else {
        ctx.fillStyle = n.color;
        ctx.fill();
        ctx.strokeStyle = isHovered ? "#ffffff" : "rgba(15, 23, 42, 0.55)";
        ctx.lineWidth = (isHovered ? 2 : 1) / Math.max(0.6, k);
        ctx.stroke();
      }
    }

    // 3. Draw crisp labels on top (always legible, fade smartly when zoomed out)
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    for (const n of nodes) {
      const isSelected = n.id === selectedId;
      const isHovered = n.id === hoverId;
      const inFocus = focusSet ? focusSet.has(n.id) : true;
      const searchMatch =
        !searchLower ||
        n.data.title.toLowerCase().includes(searchLower) ||
        n.id.toLowerCase().includes(searchLower) ||
        n.cat.includes(searchLower);
      const dimmed = (focusSet !== null && !inFocus) || !searchMatch;

      const show =
        isSelected ||
        isHovered ||
        (focusSet !== null && inFocus) ||
        (searchLower.length > 0 && searchMatch) ||
        k >= 0.72 ||
        n.degree >= 4;
      if (!show) continue;

      const r = (isSelected || isHovered ? n.r + 2 : n.r) * sizeScale;
      const fontSize = Math.max(10, Math.min(14, (11 + (n.degree >= 6 ? 1.5 : 0)) * (0.85 + 0.15 * sizeScale))) / Math.min(1.5, Math.max(0.75, k * 0.95));
      ctx.font = `${isSelected || isHovered || n.degree >= 5 ? "700" : "500"} ${fontSize}px -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif`;
      ctx.globalAlpha = dimmed ? 0.14 : isSelected || isHovered ? 1 : 0.9;
      const label = shortLabel(n.data.title);
      const ty = n.y + r + 5;
      ctx.lineWidth = 3.2 / Math.max(0.65, Math.min(1.4, k));
      ctx.strokeStyle = "rgba(19, 20, 24, 0.92)";
      ctx.strokeText(label, n.x, ty);
      ctx.fillStyle = isSelected || isHovered ? "#ffffff" : "#d8dce6";
      ctx.fillText(label, n.x, ty);
    }

    ctx.restore();
  }, []);

  const scheduleDraw = useCallback(() => {
    if (rafRef.current === null) {
      rafRef.current = window.requestAnimationFrame(draw);
    }
  }, [draw]);

  // Redraw when discrete filter/selection state changes
  useEffect(() => {
    scheduleDraw();
  }, [selectedNodeId, searchTerm, scheduleDraw]);

  // ResizeObserver for crisp high-DPI canvas backing store
  useEffect(() => {
    const wrap = wrapRef.current;
    const canvas = canvasRef.current;
    if (!wrap || !canvas) return;

    const syncSize = () => {
      const rect = wrap.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.max(1, Math.round(rect.width * dpr));
      canvas.height = Math.max(1, Math.round(rect.height * dpr));
      canvas.style.width = `${rect.width}px`;
      canvas.style.height = `${rect.height}px`;
      scheduleDraw();
    };

    syncSize();
    const ro = new ResizeObserver(syncSize);
    ro.observe(wrap);
    return () => ro.disconnect();
  }, [scheduleDraw]);

  // -------------------------------------------------------------------------
  // Live d3-force Simulation Lifecycle
  // -------------------------------------------------------------------------
  const graphSignature = useMemo(
    () =>
      `${visibleNodes.map((n) => n.id).sort().join("|")}::${visibleEdges
        .map((e) => `${e.source}>${e.target}`)
        .sort()
        .join(",")}`,
    [visibleNodes, visibleEdges]
  );

  useEffect(() => {
    simRef.current?.stop();

    const prevMap = new Map<string, ForceNode>();
    nodesRef.current.forEach((n) => prevMap.set(n.id, n));

    const addedNodes = new Set(graph?.diff_added_nodes || []);
    const addedEdges = new Set(graph?.diff_added_edges || []);
    const savedPins = pinsRef.current;
    const ph = physicsRef.current;

    const sortedNodes = [...visibleNodes].sort((a, b) => a.id.localeCompare(b.id));
    const count = sortedNodes.length;

    const simNodes: ForceNode[] = sortedNodes.map((n, idx) => {
      const cat = (n.category || n.kind || "note").toLowerCase();
      const deg = degreeMap[n.id] ?? n.degree ?? 0;
      const prev = prevMap.get(n.id);
      const pinned = ph.pinOnDrag && Boolean(savedPins[n.id]);
      const angle = (idx / Math.max(1, count)) * Math.PI * 2;
      const spread = count <= 12 ? 120 : 180 + (idx % 3) * 45;
      const initX = prev ? prev.x : Math.cos(angle) * spread;
      const initY = prev ? prev.y : Math.sin(angle) * spread;
      return {
        id: n.id,
        data: n,
        cat,
        degree: deg,
        r: nodeRadius(deg),
        color: categoryColor(cat),
        isNew: addedNodes.has(n.id),
        isPinned: pinned,
        x: pinned ? savedPins[n.id].x : initX,
        y: pinned ? savedPins[n.id].y : initY,
        vx: prev ? prev.vx : 0,
        vy: prev ? prev.vy : 0,
        fx: pinned ? savedPins[n.id].x : null,
        fy: pinned ? savedPins[n.id].y : null,
      };
    });

    const nodeById = new Map(simNodes.map((n) => [n.id, n]));
    const simLinks: ForceLink[] = [];
    const adj = new Map<string, Set<string>>();
    for (const e of visibleEdges) {
      if (!nodeById.has(e.source) || !nodeById.has(e.target) || e.source === e.target) continue;
      const key = `${e.source}->${e.target}:${e.rel}`;
      simLinks.push({
        source: e.source,
        target: e.target,
        rel: e.rel,
        isNew: addedEdges.has(key),
      });
      if (!adj.has(e.source)) adj.set(e.source, new Set());
      if (!adj.has(e.target)) adj.set(e.target, new Set());
      adj.get(e.source)!.add(e.target);
      adj.get(e.target)!.add(e.source);
    }

    nodesRef.current = simNodes;
    linksRef.current = simLinks;
    adjacencyRef.current = adj;

    const sim = forceSimulation<ForceNode>(simNodes)
      .alphaDecay(0.024)
      .velocityDecay(0.36)
      .force("x", forceX<ForceNode>(0).strength(ph.centerStrength))
      .force("y", forceY<ForceNode>(0).strength(ph.centerStrength))
      .force("charge", forceManyBody<ForceNode>().strength(-ph.repelStrength).distanceMax(900))
      .force(
        "link",
        forceLink<ForceNode, ForceLink>(simLinks)
          .id((d) => d.id)
          .distance(ph.linkDistance)
          .strength(ph.linkStrength)
      )
      .force("collide", forceCollide<ForceNode>().radius((d) => d.r + 18).iterations(2))
      .on("tick", () => {
        scheduleDraw();
      })
      .on("end", () => {
        setSimActive(false);
      });

    simRef.current = sim;
    setSimActive(true);
    scheduleDraw();

    return () => {
      sim.stop();
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [graphSignature]);

  // Apply slider physics & display updates live without resetting node positions!
  useEffect(() => {
    const sim = simRef.current;
    if (!sim) return;
    sim.force("x", forceX<ForceNode>(0).strength(physics.centerStrength));
    sim.force("y", forceY<ForceNode>(0).strength(physics.centerStrength));
    sim.force("charge", forceManyBody<ForceNode>().strength(-physics.repelStrength).distanceMax(900));
    sim.force("collide", forceCollide<ForceNode>().radius((d) => d.r * physics.nodeSize + 18).iterations(2));
    const linkForce = sim.force("link") as ReturnType<typeof forceLink<ForceNode, ForceLink>> | undefined;
    if (linkForce) {
      linkForce.distance(physics.linkDistance).strength(physics.linkStrength);
    }
    if (!physics.pinOnDrag) {
      for (const n of nodesRef.current) {
        n.fx = null;
        n.fy = null;
        n.isPinned = false;
      }
    }
    sim.alpha(0.45).restart();
    setSimActive(true);
    scheduleDraw();
  }, [physics, scheduleDraw]);

  const handleReheat = useCallback(() => {
    const sim = simRef.current;
    if (!sim) return;
    const count = nodesRef.current.length;
    nodesRef.current.forEach((n, idx) => {
      n.fx = null;
      n.fy = null;
      n.isPinned = false;
      const angle = (idx / Math.max(1, count)) * Math.PI * 2;
      n.vx += Math.cos(angle) * 4;
      n.vy += Math.sin(angle) * 4;
    });
    camRef.current = { x: 0, y: 0, k: 0.88 };
    sim.alpha(1).restart();
    setSimActive(true);
    scheduleDraw();
  }, [scheduleDraw]);

  const handleResetView = useCallback(() => {
    camRef.current = { x: 0, y: 0, k: 0.88 };
    scheduleDraw();
  }, [scheduleDraw]);

  // -------------------------------------------------------------------------
  // Pointer Interaction: World Hit-Test, Elastic Spring Drag, Wheel Zoom, Pan
  // -------------------------------------------------------------------------
  const clientToWorld = useCallback((clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return { wx: 0, wy: 0 };
    const rect = canvas.getBoundingClientRect();
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;
    const { x: camX, y: camY, k } = camRef.current;
    return {
      wx: (sx - rect.width / 2 - camX) / k,
      wy: (sy - rect.height / 2 - camY) / k,
    };
  }, []);

  const findNodeAt = useCallback((wx: number, wy: number): ForceNode | null => {
    const pad = 6 / Math.max(0.45, camRef.current.k);
    const sizeScale = physicsRef.current.nodeSize;
    const nodes = nodesRef.current;
    for (let i = nodes.length - 1; i >= 0; i--) {
      const n = nodes[i];
      const dx = wx - n.x;
      const dy = wy - n.y;
      const hitR = n.r * sizeScale + pad;
      if (dx * dx + dy * dy <= hitR * hitR) return n;
    }
    return null;
  }, []);

  const handleDoubleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const { wx, wy } = clientToWorld(e.clientX, e.clientY);
    const hit = findNodeAt(wx, wy);
    if (hit) {
      setSelectedNodeId(hit.id);
      setReaderOpen(true);
    }
  };

  // Resolve [[wikilink]] click to matching node id inside the current graph
  const handleWikilinkClick = useCallback(
    (rawTarget: string) => {
      const key = rawTarget.replace(/\.md$/i, "").toLowerCase();
      const match = graph?.nodes.find((n) => {
        const stem = n.id.split("/").pop()?.replace(/\.md$/i, "").toLowerCase() || "";
        return (
          stem === key ||
          n.id.toLowerCase() === key ||
          n.id.toLowerCase() === `${key}.md` ||
          n.title.toLowerCase() === key
        );
      });
      if (match) {
        setSelectedNodeId(match.id);
      }
    },
    [graph]
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (lightboxFig) setLightboxFig(null);
        else if (readerOpen) setReaderOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [lightboxFig, readerOpen]);

  const deriveSlug = (node: GraphNodeData | null): string => {
    if (!node) return "";
    const parts = node.id.split("/");
    const fname = parts[parts.length - 1] || "";
    if (node.id.startsWith("wiki/sources/")) {
      return fname.replace(/-deep-reading\.md$/i, "").replace(/\.md$/i, "");
    }
    if (node.id.startsWith("raw/papers/") && parts.length >= 3) {
      return parts[2];
    }
    return "";
  };

  const refreshPaperInteractions = useCallback(async (node: GraphNodeData | null) => {
    const slug = deriveSlug(node);
    if (!slug) {
      setPaperInteractions([]);
      return;
    }
    try {
      const res = await api.listFeedback("all", slug);
      setPaperInteractions(res.items || []);
    } catch {
      setPaperInteractions([]);
    }
  }, []);

  useEffect(() => {
    setShowOtherPaperFigs(false);
    setSelectedQuote("");
    setSelPopover(null);
    setPopoverExpanded(false);
    setFbResult(null);
    setFbOpen(false);
    setSummaryOpen(false);
    setReingestNotice("");
    if (readerOpen && selectedNode) {
      refreshPaperInteractions(selectedNode);
    }
  }, [selectedNodeId, readerOpen, selectedNode, refreshPaperInteractions]);

  const handleReaderMouseUp = () => {
    const selection = window.getSelection();
    const selText = selection?.toString().trim() || "";
    if (!selection || selText.length < 4 || selText.length > 800 || selection.rangeCount === 0) {
      if (!popoverExpanded) setSelPopover(null);
      return;
    }
    const modalEl = modalRef.current;
    if (!modalEl) {
      setSelectedQuote(selText);
      return;
    }
    const rect = selection.getRangeAt(0).getBoundingClientRect();
    const modalRect = modalEl.getBoundingClientRect();
    const rawTop = rect.top - modalRect.top - 42;
    const below = rawTop < 56;
    const top = below ? rect.bottom - modalRect.top + 8 : rawTop;
    const rawLeft = rect.left - modalRect.left + rect.width / 2;
    const left = Math.max(130, Math.min(modalRect.width - 130, rawLeft));
    setSelectedQuote(selText);
    setFbResult(null);
    setPopoverExpanded(false);
    setSelPopover({ top, left, below });
  };

  const openInlineAsk = (type: FeedbackIssueType) => {
    setReceipt("");
    setFbType(type);
    setFbResult(null);
    setSummaryOpen(false);
    setFbOpen(false);
    // Expand right next to the highlighted text instead of jumping to top!
    if (selPopover && modalRef.current) {
      const mRect = modalRef.current.getBoundingClientRect();
      const cardW = Math.min(396, mRect.width - 24);
      const cardMaxH = 260;
      const clampedLeft = Math.max(cardW / 2 + 12, Math.min(mRect.width - cardW / 2 - 12, selPopover.left));
      let nextTop = selPopover.top;
      if (nextTop + cardMaxH > mRect.height - 16) {
        nextTop = Math.max(66, mRect.height - cardMaxH - 16);
      }
      setSelPopover({ ...selPopover, top: nextTop, left: clampedLeft });
      setPopoverExpanded(true);
    } else {
      setFbOpen(true);
    }
    window.setTimeout(() => fbInputRef.current?.focus(), 60);
  };

  const handleSubmitFeedback = async () => {
    if (!fbMsg.trim() || !selectedNode || fbBusy) return;
    setFbBusy(true);
    setFbResult(null);
    setReceipt("");
    try {
      if (hosted && fbType === "question") {
        await sendQuestion(selectedNode.title + " · " + selectedNode.id, selectedQuote || selectedNode.title,
          fbMsg.trim(), selectedQuote ? preview?.content : "");
        setReceipt("已发送到当前 DSH 会话，请在对话中查看回答。");
        setFbMsg("");
        return;
      }
      const res = await api.createFeedback({
        slug: deriveSlug(selectedNode),
        note_id: selectedNode.id,
        issue_type: fbType,
        quote: selectedQuote,
        message: fbMsg.trim(),
      });
      setFbResult(res.entry);
      setFbMsg("");
      await refreshPaperInteractions(selectedNode);
    } catch (err) {
      setReceipt(String(err));
    } finally {
      setFbBusy(false);
    }
  };

  const handleToggleInteractionStatus = async (entry: FeedbackEntry) => {
    const next = entry.status === "open" ? "fixed" : "open";
    try {
      await api.resolveFeedback(entry.id, next);
      await refreshPaperInteractions(selectedNode);
    } catch {
      // ignore cleanly
    }
  };

  const handleReingestWithInteractions = async () => {
    const slug = deriveSlug(selectedNode);
    if (!slug) return;
    setReingestBusy(true);
    setReingestNotice("");
    try {
      const res = await api.reingestLibraryItem(slug);
      setReingestNotice(`已触发重消化升级（${res.run_id}）：全部 ${paperInteractions.length} 条互动已注入 rough_read_packet.json，完成后刷新即可查看新版摘要！`);
    } catch (e) {
      setReingestNotice(`触发失败：${String(e)}`);
    } finally {
      setReingestBusy(false);
    }
  };

  // One-click jump from LibraryView -> clear filters, select node, open full-page reader
  useEffect(() => {
    if (!pendingOpenNodeId || !graph) return;
    setActiveCategories([]);
    setHideSources(false);
    setSelectedDomain("all");
    setSearchTerm("");
    setSelectedNodeId(pendingOpenNodeId);
    setReaderOpen(true);
    onPendingNodeHandled?.();
  }, [pendingOpenNodeId, graph, onPendingNodeHandled]);

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return;
    const { wx, wy } = clientToWorld(e.clientX, e.clientY);
    const hit = findNodeAt(wx, wy);
    e.currentTarget.setPointerCapture(e.pointerId);

    if (hit) {
      dragRef.current = {
        mode: "node",
        node: hit,
        startClientX: e.clientX,
        startClientY: e.clientY,
        startCamX: camRef.current.x,
        startCamY: camRef.current.y,
        moved: false,
      };
      hit.fx = hit.x;
      hit.fy = hit.y;
      // Obsidian elastic drag: gently reheat simulation so neighbors sway smoothly!
      simRef.current?.alphaTarget(0.32).restart();
      setSimActive(true);
    } else {
      dragRef.current = {
        mode: "pan",
        node: null,
        startClientX: e.clientX,
        startClientY: e.clientY,
        startCamX: camRef.current.x,
        startCamY: camRef.current.y,
        moved: false,
      };
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const d = dragRef.current;
    const canvas = canvasRef.current;
    if (d.mode === "node" && d.node) {
      if (Math.abs(e.clientX - d.startClientX) > 3 || Math.abs(e.clientY - d.startClientY) > 3) {
        d.moved = true;
      }
      const { wx, wy } = clientToWorld(e.clientX, e.clientY);
      d.node.fx = wx;
      d.node.fy = wy;
      if (canvas) canvas.style.cursor = "grabbing";
      scheduleDraw();
      return;
    }

    if (d.mode === "pan") {
      const dx = e.clientX - d.startClientX;
      const dy = e.clientY - d.startClientY;
      if (Math.abs(dx) > 3 || Math.abs(dy) > 3) d.moved = true;
      camRef.current.x = d.startCamX + dx;
      camRef.current.y = d.startCamY + dy;
      if (canvas) canvas.style.cursor = "grabbing";
      scheduleDraw();
      return;
    }

    // Hover detection
    const { wx, wy } = clientToWorld(e.clientX, e.clientY);
    const hit = findNodeAt(wx, wy);
    const nextHover = hit ? hit.id : null;
    if (nextHover !== hoveredRef.current) {
      hoveredRef.current = nextHover;
      scheduleDraw();
    }
    if (canvas) canvas.style.cursor = hit ? "pointer" : "grab";
  };

  const handlePointerUp = () => {
    const d = dragRef.current;
    if (d.mode === "node" && d.node) {
      const node = d.node;
      simRef.current?.alphaTarget(0);
      if (d.moved) {
        if (physicsRef.current.pinOnDrag) {
          node.isPinned = true;
          const patch = { [node.id]: { x: Math.round(node.x), y: Math.round(node.y) } };
          setPins((prev) => ({ ...prev, ...patch }));
          api.savePins(patch).catch(() => {});
        } else {
          // Release pin so node springs back into organic equilibrium!
          node.fx = null;
          node.fy = null;
          node.isPinned = false;
        }
      } else {
        if (!physicsRef.current.pinOnDrag) {
          node.fx = null;
          node.fy = null;
        }
        setSelectedNodeId(node.id);
      }
    } else if (d.mode === "pan" && !d.moved) {
      setSelectedNodeId(null);
    }
    dragRef.current.mode = "none";
    dragRef.current.node = null;
    if (canvasRef.current) canvasRef.current.style.cursor = hoveredRef.current ? "pointer" : "grab";
  };

  const handlePointerLeave = () => {
    if (dragRef.current.mode === "none" && hoveredRef.current !== null) {
      hoveredRef.current = null;
      scheduleDraw();
    }
  };

  const handleWheel = useCallback(
    (e: WheelEvent) => {
      e.preventDefault();
      const canvas = canvasRef.current;
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left - rect.width / 2;
      const sy = e.clientY - rect.top - rect.height / 2;
      const cam = camRef.current;
      const factor = e.deltaY < 0 ? 1.12 : 0.89;
      const nextK = Math.min(3.8, Math.max(0.28, cam.k * factor));
      const ratio = nextK / cam.k;
      cam.x = sx - (sx - cam.x) * ratio;
      cam.y = sy - (sy - cam.y) * ratio;
      cam.k = nextK;
      scheduleDraw();
    },
    [scheduleDraw]
  );

  // Attach non-passive wheel listener so scrolling zooms instead of scrolling page
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.addEventListener("wheel", handleWheel, { passive: false });
    return () => canvas.removeEventListener("wheel", handleWheel);
  }, [handleWheel]);

  const hiddenRaw = graph?.hidden_counts?.raw ?? 0;
  const hiddenAssets = graph?.hidden_counts?.assets ?? 0;
  const totalHidden = hiddenRaw + hiddenAssets;

  const inspectorFigures: FigureRef[] = useMemo(() => {
    if (preview?.figures && preview.figures.length > 0) return preview.figures;
    const metaFigs = selectedNode?.meta?.figures;
    return Array.isArray(metaFigs) ? (metaFigs as FigureRef[]) : [];
  }, [preview, selectedNode]);

  const inspectorSources = useMemo(() => {
    if (preview?.raw_sources && preview.raw_sources.length > 0) return preview.raw_sources;
    const metaSrc = selectedNode?.meta?.raw_sources;
    return Array.isArray(metaSrc) ? (metaSrc as { ref: string; locator: string; title?: string }[]) : [];
  }, [preview, selectedNode]);

  // Split figures into "directly embedded in this page" vs "other figures from same cited paper"
  const { directFigures, otherPaperFigures } = useMemo(() => {
    const md = preview?.content || "";
    const direct: FigureRef[] = [];
    const others: FigureRef[] = [];
    for (const fig of inspectorFigures) {
      if (md && md.includes(fig.id)) direct.push(fig);
      else others.push(fig);
    }
    return { directFigures: direct, otherPaperFigures: others };
  }, [inspectorFigures, preview]);

  const triggerRefresh = (
    ver = selectedVersion || undefined,
    dom = selectedDomain,
    raw = showRawAndAssets
  ) => {
    onRefresh(ver, dom, raw, raw);
  };

  return (
    <div className="rf-view-wrap">
      <div className="rf-toolbar">
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <strong style={{ fontSize: 13.5 }}>视图 A · 知识星系（Obsidian 活体物理 · d3-force）</strong>
          <span className="badge primary">知识节点 {visibleNodes.length}</span>
          <span className="badge">关联边 {visibleEdges.length}</span>
          <span className={`badge ${simActive ? "success" : ""}`}>
            <Sparkles size={10} /> {simActive ? "物理演进中" : "已稳态"}
          </span>
          {(graph?.diff_added_nodes.length ?? 0) > 0 && (
            <span className="badge success">
              <GitCompare size={11} /> 快照新增 +{graph?.diff_added_nodes.length}
            </span>
          )}
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <label className="small-muted">版本快照：</label>
          <select
            className="btn sm"
            value={selectedVersion}
            onChange={(e) => {
              const v = e.target.value;
              setSelectedVersion(v);
              triggerRefresh(v || undefined, selectedDomain, showRawAndAssets);
            }}
          >
            <option value="">最新实时态 ({graph?.current_version || "live"})</option>
            {(graph?.versions || []).map((v) => (
              <option key={v} value={v}>
                快照 {v}
              </option>
            ))}
          </select>

          {(graph?.domains || []).length > 0 && (
            <div style={{ display: "flex", gap: 4, flexWrap: "wrap", alignItems: "center" }}>
              <button
                className={`btn sm ${selectedDomain === "all" ? "primary" : ""}`}
                onClick={() => {
                  setSelectedDomain("all");
                  triggerRefresh(selectedVersion || undefined, "all", showRawAndAssets);
                }}
              >
                全部宇宙
              </button>
              {(graph?.domains || []).map((d) => (
                <button
                  key={d.id}
                  className={`btn sm ${selectedDomain === d.id ? "primary" : ""}`}
                  onClick={() => {
                    setSelectedDomain(d.id);
                    triggerRefresh(selectedVersion || undefined, d.id, showRawAndAssets);
                  }}
                >
                  {d.id === "incubating" ? `孵化池 (${d.count})` : `${d.id} (${d.count})`}
                </button>
              ))}
            </div>
          )}

          <button className="btn sm" onClick={() => triggerRefresh()}>
            <RefreshCw size={12} /> 刷新
          </button>
        </div>
      </div>

      <div className="rf-body">
        <div className="obsidian-canvas" ref={wrapRef}>
          {/* Top-left search + top-right view toggles */}
          <div className="obsidian-hud-top">
            <div className="obsidian-search">
              <Search size={13} color="#9ca3af" />
              <input
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="筛选知识节点…"
              />
              {searchTerm && (
                <button
                  style={{ background: "none", border: "none", color: "#9ca3af", cursor: "pointer", padding: 0 }}
                  onClick={() => setSearchTerm("")}
                >
                  <X size={12} />
                </button>
              )}
            </div>

            <div className="obsidian-ctrl-group">
              <button
                className={`obsidian-pill-btn ${hideSources ? "active" : ""}`}
                onClick={() => setHideSources((v) => !v)}
                title="隐藏 wiki/sources 摘要节点，仅看纯粹领域概念网"
              >
                <Layers size={12} /> {hideSources ? "已隐来源摘要" : "隐藏来源摘要"}
              </button>
              <button
                className={`obsidian-pill-btn ${showRawAndAssets ? "active" : ""}`}
                onClick={() => {
                  const next = !showRawAndAssets;
                  setShowRawAndAssets(next);
                  triggerRefresh(selectedVersion || undefined, selectedDomain, next);
                }}
                title="默认对齐 Obsidian showAttachments:false，按需显示原始 PDF 与裁剪图节点"
              >
                <ImageIcon size={12} /> {showRawAndAssets ? "显示原料/图表：开" : "显示原料/图表：关"}
              </button>
              <button
                className={`obsidian-pill-btn ${showForcesPanel ? "active" : ""}`}
                onClick={() => setShowForcesPanel((v) => !v)}
                title="像 Obsidian 一样实时调节中心力、斥力与弹簧距离"
              >
                <SlidersHorizontal size={12} /> 物理参数
              </button>
              <button className="obsidian-pill-btn" onClick={handleReheat} title="重新加热并弹开整个星系">
                <RefreshCw size={12} /> 弹开
              </button>
              <button className="obsidian-pill-btn" onClick={handleResetView} title="重置缩放与居中">
                <Maximize2 size={12} /> 复位
              </button>
            </div>
          </div>

          {/* Collapsible Obsidian-style Display & Physics Controls */}
          {showForcesPanel && (
            <div className="obsidian-forces-panel">
              <div className="obsidian-legend-title" style={{ marginBottom: 8 }}>
                <span>显示与物理参数</span>
                <button
                  style={{ background: "none", border: "none", color: "#93c5fd", fontSize: 11, cursor: "pointer", padding: 0 }}
                  onClick={() => setPhysics(DEFAULT_PHYSICS)}
                >
                  恢复默认
                </button>
              </div>

              <label className="force-slider-row">
                <span>节点大小 <code>{physics.nodeSize.toFixed(2)}×</code></span>
                <input
                  type="range"
                  min={0.5}
                  max={2.2}
                  step={0.05}
                  value={physics.nodeSize}
                  onChange={(e) => setPhysics((p) => ({ ...p, nodeSize: Number(e.target.value) }))}
                />
              </label>

              <label className="force-slider-row">
                <span>连线粗细 <code>{physics.lineSize.toFixed(2)}×</code></span>
                <input
                  type="range"
                  min={0.5}
                  max={2.5}
                  step={0.05}
                  value={physics.lineSize}
                  onChange={(e) => setPhysics((p) => ({ ...p, lineSize: Number(e.target.value) }))}
                />
              </label>

              <div style={{ borderTop: "1px solid rgba(255,255,255,0.09)", margin: "6px 0 8px" }} />

              <label className="force-slider-row">
                <span>中心力 <code>{physics.centerStrength.toFixed(3)}</code></span>
                <input
                  type="range"
                  min={0.01}
                  max={0.2}
                  step={0.005}
                  value={physics.centerStrength}
                  onChange={(e) => setPhysics((p) => ({ ...p, centerStrength: Number(e.target.value) }))}
                />
              </label>

              <label className="force-slider-row">
                <span>斥力 <code>{physics.repelStrength}</code></span>
                <input
                  type="range"
                  min={120}
                  max={1500}
                  step={20}
                  value={physics.repelStrength}
                  onChange={(e) => setPhysics((p) => ({ ...p, repelStrength: Number(e.target.value) }))}
                />
              </label>

              <label className="force-slider-row">
                <span>连线距离 <code>{physics.linkDistance}</code></span>
                <input
                  type="range"
                  min={50}
                  max={280}
                  step={4}
                  value={physics.linkDistance}
                  onChange={(e) => setPhysics((p) => ({ ...p, linkDistance: Number(e.target.value) }))}
                />
              </label>

              <label className="force-slider-row">
                <span>连线弹性 <code>{physics.linkStrength.toFixed(2)}</code></span>
                <input
                  type="range"
                  min={0.05}
                  max={1}
                  step={0.05}
                  value={physics.linkStrength}
                  onChange={(e) => setPhysics((p) => ({ ...p, linkStrength: Number(e.target.value) }))}
                />
              </label>

              <div className="force-mode-row">
                <button
                  className={`obsidian-pill-btn ${!physics.pinOnDrag ? "active" : ""}`}
                  style={{ flex: 1, justifyContent: "center" }}
                  onClick={() => setPhysics((p) => ({ ...p, pinOnDrag: false }))}
                >
                  弹性跟随
                </button>
                <button
                  className={`obsidian-pill-btn ${physics.pinOnDrag ? "active" : ""}`}
                  style={{ flex: 1, justifyContent: "center" }}
                  onClick={() => setPhysics((p) => ({ ...p, pinOnDrag: true }))}
                >
                  <Pin size={11} /> 拖拽钉住
                </button>
              </div>
            </div>
          )}

          {/* Live 60 FPS HTML5 Canvas */}
          <canvas
            ref={canvasRef}
            className="obsidian-canvas-el"
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            onPointerLeave={handlePointerLeave}
            onDoubleClick={handleDoubleClick}
          />

          {/* Compact fixed Legend (图示) — multi-select true subgraph filter */}
          <div className="obsidian-legend">
            <div className="obsidian-legend-title">
              <span>图示 · 知识分类（可多选子图重排）</span>
              {activeCategories.length > 0 && (
                <button
                  style={{ background: "none", border: "none", color: "#93c5fd", fontSize: 11, cursor: "pointer", padding: 0 }}
                  onClick={() => setActiveCategories([])}
                >
                  显示全部
                </button>
              )}
            </div>
            <div className="obsidian-cat-grid">
              {categories.map((c) => {
                const isSelected = activeCategories.includes(c.id);
                const isMuted = activeCategories.length > 0 && !isSelected;
                return (
                  <button
                    key={c.id}
                    className={`obsidian-cat-chip ${isSelected ? "selected" : ""} ${isMuted ? "muted" : ""}`}
                    onClick={() =>
                      setActiveCategories((prev) =>
                        prev.includes(c.id) ? prev.filter((x) => x !== c.id) : [...prev, c.id]
                      )
                    }
                    title="点击加入/移除子图筛选（支持多选叠加并重排连线）"
                  >
                    <span className="obsidian-dot" style={{ background: categoryColor(c.id) }} />
                    <span>{CATEGORY_LABELS[c.id] || c.id}</span>
                    <span style={{ color: "#9ca3af" }}>{c.count}</span>
                  </button>
                );
              })}
            </div>
            <div className="obsidian-line-hints">
              <span>● 圆点大小 = 被连接次数</span>
              <span>— 双链 wikilink</span>
              <span style={{ color: "#4ade80" }}>┄ 新增 +NEW</span>
              <span style={{ color: "#fbbf24" }}>◌ 悬空待补</span>
            </div>
          </div>

          <div className="obsidian-summary-bar">
            {visibleNodes.length} 个知识节点 · {visibleEdges.length} 条关联
            {!showRawAndAssets && totalHidden > 0 && (
              <span>（已隐藏 {hiddenRaw} 个原始文件 · {hiddenAssets} 个图表节点）</span>
            )}
          </div>
        </div>

        {/* Right Inspector: Definition, Grounding Figure Gallery, Sources, Related */}
        <aside className="rf-inspector">
          <strong style={{ fontSize: 13 }}>节点详情与证据画廊</strong>
          {!selectedNode ? (
            <div className="small-muted" style={{ lineHeight: 1.6 }}>
              <div>• <strong>拖拽任意圆点</strong>，相邻知识会像弹簧一样跟着晃动（松手自动冷却停稳）。</div>
              <div>• 点击右上角 <strong>物理参数</strong>，实时滑调中心力、斥力与连线距离。</div>
              <div>• 点击节点查看提炼内容、<code>#pX</code> 溯源与裁剪图表画廊；滚轮缩放、空白处拖拽平移。</div>
              <div style={{ marginTop: 8, padding: "8px 10px", borderRadius: 8, background: "#f8fafc", border: "1px solid #e2e8f0" }}>
                <strong>为什么图里不塞满 PDF 和图片？</strong>
                <div style={{ marginTop: 4 }}>
                  对齐你的 Obsidian <code>path:wiki</code> + <code>showAttachments:false</code> 规范：主图呈领域知识星系，原文与 <code>fig_NN.jpg</code> 退居右侧证据画廊。
                </div>
              </div>
            </div>
          ) : (
            <>
              <div className="card">
                <div style={{ display: "flex", gap: 5, flexWrap: "wrap", marginBottom: 6 }}>
                  <span
                    className="badge"
                    style={{
                      background: `${categoryColor(selectedNode.category || selectedNode.kind)}20`,
                      color: "#0f172a",
                      borderColor: categoryColor(selectedNode.category || selectedNode.kind),
                    }}
                  >
                    <span
                      className="obsidian-dot"
                      style={{ background: categoryColor(selectedNode.category || selectedNode.kind) }}
                    />
                    {selectedNode.category || selectedNode.kind}
                  </span>
                  {selectedNode.domain && <span className="badge primary">{selectedNode.domain}</span>}
                  <span className="badge">连接度 {degreeMap[selectedNode.id] ?? selectedNode.degree ?? 0}</span>
                  <span className={`badge ${selectedNode.status === "dangling" ? "warn" : "success"}`}>
                    {selectedNode.status === "dangling" ? "待补概念" : selectedNode.status}
                  </span>
                </div>
                <strong style={{ fontSize: 14 }}>{selectedNode.title}</strong>
                <div className="mono small-muted" style={{ marginTop: 4, wordBreak: "break-all" }}>
                  {selectedNode.id}
                </div>
                {preview?.content && (
                  <button
                    className="btn primary sm"
                    style={{ marginTop: 10, width: "100%", justifyContent: "center" }}
                    onClick={() => setReaderOpen(true)}
                  >
                    <BookOpen size={13} /> 打开详细知识页（含内联图表与双链）
                  </button>
                )}
              </div>

              {preview?.kind === "image" && preview.url && (
                <div className="card">
                  <div className="small-muted" style={{ marginBottom: 6 }}>图表附件预览：</div>
                  <PaperImage
                    src={preview.url}
                    alt={selectedNode.title}
                    style={{ width: "100%", borderRadius: 8, cursor: "zoom-in" }}
                    onClick={() =>
                      setLightboxFig({
                        id: selectedNode.id,
                        url: preview.url!,
                        caption: selectedNode.title,
                      })
                    }
                  />
                </div>
              )}

              {directFigures.length > 0 && (
                <div className="card">
                  <div className="card-title" style={{ marginBottom: 8 }}>
                    <span>本页直引图（{directFigures.length} 张）</span>
                    <span className="small-muted" style={{ fontWeight: 400 }}>点击放大</span>
                  </div>
                  <div className="fig-gallery">
                    {directFigures.map((fig) => (
                      <button
                        key={fig.id}
                        className="fig-thumb-card"
                        onClick={() => setLightboxFig(fig)}
                        title={fig.caption}
                      >
                        <PaperImage src={fig.url} alt={fig.caption} loading="lazy" />
                        <div className="fig-thumb-meta">
                          {fig.source_page ? <strong>#p{fig.source_page} · </strong> : null}
                          {fig.caption}
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {otherPaperFigures.length > 0 && (
                <div className="card" style={{ padding: 8 }}>
                  <button
                    className="fig-group-toggle"
                    onClick={() => setShowOtherPaperFigs((v) => !v)}
                  >
                    <span>同论文其他图表（{otherPaperFigures.length} 张）</span>
                    {showOtherPaperFigs ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                  </button>
                  {showOtherPaperFigs && (
                    <div className="fig-gallery" style={{ marginTop: 8 }}>
                      {otherPaperFigures.map((fig) => (
                        <button
                          key={fig.id}
                          className="fig-thumb-card"
                          onClick={() => setLightboxFig(fig)}
                          title={fig.caption}
                        >
                          <PaperImage src={fig.url} alt={fig.caption} loading="lazy" />
                          <div className="fig-thumb-meta">
                            {fig.source_page ? <strong>#p{fig.source_page} · </strong> : null}
                            {fig.caption}
                          </div>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {preview?.related && preview.related.length > 0 && (
                <div className="card">
                  <div className="small-muted" style={{ marginBottom: 6 }}>关联知识（点击跳转）：</div>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 5 }}>
                    {preview.related.map((rel) => (
                      <button
                        key={rel.id}
                        className="rel-chip"
                        onClick={() => setSelectedNodeId(rel.id)}
                      >
                        <span
                          className="obsidian-dot"
                          style={{ background: categoryColor(rel.category) }}
                        />
                        {rel.title}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {inspectorSources.length > 0 && (
                <div className="card">
                  <div className="small-muted" style={{ marginBottom: 6 }}>原始溯源（raw/ 硬只读）：</div>
                  <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                    {inspectorSources.map((s, idx) => (
                      <div key={`${s.ref}-${idx}`} className="mono" style={{ fontSize: 10.5, color: "#334155", wordBreak: "break-all" }}>
                        • {s.ref}
                        {s.locator}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {preview?.content && (
                <div className="card">
                  <div className="card-title" style={{ marginBottom: 6 }}>
                    <span>内容预览</span>
                    <button
                      style={{ background: "none", border: "none", color: "#2563eb", fontSize: 11, fontWeight: 600, cursor: "pointer", padding: 0 }}
                      onClick={() => setReaderOpen(true)}
                    >
                      展开全文 →
                    </button>
                  </div>
                  <MarkdownView
                    content={preview.content}
                    compact
                    figures={inspectorFigures}
                    onWikilinkClick={handleWikilinkClick}
                    onImageClick={setLightboxFig}
                  />
                </div>
              )}
            </>
          )}
        </aside>
      </div>

      {readerOpen && selectedNode && preview?.content && (
        <div className="note-reader-backdrop" onClick={() => setReaderOpen(false)}>
          <div className="note-reader-modal" ref={modalRef} onClick={(e) => e.stopPropagation()}>
            {/* Instant Floating Selection Popover — expands into inline composer right beside text */}
            {selPopover && selectedQuote && !popoverExpanded && (
              <div
                className={`reader-float-pop ${selPopover.below ? "below" : ""}`}
                style={{ top: selPopover.top, left: selPopover.left }}
                onMouseDown={(e) => e.preventDefault()}
              >
                <button type="button" className="rfp-btn primary" onClick={() => openInlineAsk("question")}>
                  <MessageSquarePlus size={12} /> {hosted ? "问 DSH" : "问 @chief"}
                </button>
                <button type="button" className="rfp-btn warn" onClick={() => openInlineAsk("missing_point")}>
                  标疑 / 反馈
                </button>
                <button
                  type="button"
                  className="rfp-close"
                  onClick={() => {
                    setSelPopover(null);
                    setSelectedQuote("");
                  }}
                  title="关闭"
                >
                  <X size={12} />
                </button>
              </div>
            )}

            {selPopover && selectedQuote && popoverExpanded && (
              <div
                className="reader-float-card"
                style={{ top: selPopover.top, left: selPopover.left }}
                onClick={(e) => e.stopPropagation()}
              >
                <div className="rfc-head">
                  <span className="rfc-quote">
                    「{selectedQuote.slice(0, 72)}{selectedQuote.length > 72 ? "…" : ""}」
                  </span>
                  <button
                    type="button"
                    className="btn sm"
                    style={{ padding: "2px 6px" }}
                    onClick={() => {
                      setPopoverExpanded(false);
                      setSelPopover(null);
                      setSelectedQuote("");
                      setFbResult(null);
                    }}
                    title="关闭"
                  >
                    <X size={12} />
                  </button>
                </div>
                <div className="rfc-types">
                  {FEEDBACK_TYPES.map((ft) => (
                    <button
                      key={ft.id}
                      type="button"
                      className={`btn sm ${fbType === ft.id ? "primary" : ""}`}
                      style={{ padding: "2px 7px", fontSize: 11 }}
                      onClick={() => setFbType(ft.id)}
                    >
                      {ft.label}
                    </button>
                  ))}
                </div>
                <div style={{ display: "flex", gap: 6 }}>
                  <input
                    ref={fbInputRef}
                    className="chat-input"
                    style={{ height: 32, fontSize: 12 }}
                    value={fbMsg}
                    onChange={(e) => setFbMsg(e.target.value)}
                    placeholder={
                      fbType === "question" ? (hosted ? "针对选段提问，发送到当前会话" : "直接针对这段话向 @chief 提问…") : "写下疑虑或消化问题…"
                    }
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.shiftKey) handleSubmitFeedback();
                      if (e.key === "Escape") {
                        e.stopPropagation();
                        setPopoverExpanded(false);
                        setSelPopover(null);
                      }
                    }}
                  />
                  <button
                    className="btn primary sm"
                    style={{ whiteSpace: "nowrap" }}
                    onClick={handleSubmitFeedback}
                    disabled={fbBusy || !fbMsg.trim()}
                  >
                    <Send size={12} /> {fbBusy ? "处理…" : "发送"}
                  </button>
                </div>
                {receipt && <div role="status" className="rfc-result">{receipt}</div>}
                {fbResult && (
                  <div className="rfc-result">
                    <div className="small-muted">
                      ✅ 已记入互动汇总 <code>{fbResult.id}</code>
                    </div>
                    {fbResult.answer && (
                      <div style={{ marginTop: 4, fontSize: 12, lineHeight: 1.5, color: "#0f172a" }}>
                        <strong>Chief ({fbResult.provider || "mock"})：</strong>
                        {fbResult.answer}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            <div className="note-reader-head">
              <div style={{ minWidth: 0 }}>
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 6 }}>
                  <span
                    className="badge"
                    style={{
                      background: `${categoryColor(selectedNode.category || selectedNode.kind)}22`,
                      color: "#0f172a",
                      borderColor: categoryColor(selectedNode.category || selectedNode.kind),
                    }}
                  >
                    <span
                      className="obsidian-dot"
                      style={{ background: categoryColor(selectedNode.category || selectedNode.kind) }}
                    />
                    {selectedNode.category || selectedNode.kind}
                  </span>
                  {selectedNode.domain && <span className="badge primary">{selectedNode.domain}</span>}
                  <span className="badge">连接度 {degreeMap[selectedNode.id] ?? selectedNode.degree ?? 0}</span>
                </div>
                <strong style={{ fontSize: 18, color: "#0f172a" }}>{selectedNode.title}</strong>
                <div className="mono small-muted" style={{ marginTop: 3 }}>{selectedNode.id}</div>
              </div>
              <div style={{ display: "flex", gap: 6, flexShrink: 0, flexWrap: "wrap" }}>
                <button
                  className={`btn sm ${summaryOpen ? "primary" : ""}`}
                  onClick={() => {
                    setSummaryOpen((v) => !v);
                    setFbOpen(false);
                    setSelPopover(null);
                    refreshPaperInteractions(selectedNode);
                  }}
                >
                  <History size={13} /> 互动汇总 ({paperInteractions.length})
                </button>
                <button
                  className="btn sm primary"
                  onClick={() => {
                    setFbType("question");
                    setSummaryOpen(false);
                    setFbOpen((o) => !o);
                    window.setTimeout(() => fbInputRef.current?.focus(), 60);
                  }}
                >
                  <MessageSquarePlus size={13} /> {hosted ? "问 DSH" : "问 @chief"}
                </button>
                <button className="btn sm" onClick={() => setReaderOpen(false)}>
                  <X size={14} /> 关闭 (Esc)
                </button>
              </div>
            </div>

            {selectedQuote && fbOpen && (
              <div className="reader-sel-bar">
                <span className="reader-sel-quote">已引用划选：「{selectedQuote.slice(0, 100)}{selectedQuote.length > 100 ? "…" : ""}」</span>
                <button className="btn sm" onClick={() => setSelectedQuote("")}>
                  <X size={11} /> 清除引用
                </button>
              </div>
            )}

            {fbOpen && (
              <div className="reader-fb-panel">
                <div style={{ display: "flex", flexWrap: "wrap", gap: 5, alignItems: "center" }}>
                  <span className="small-muted">类型：</span>
                  {FEEDBACK_TYPES.map((ft) => (
                    <button
                      key={ft.id}
                      className={`btn sm ${fbType === ft.id ? "primary" : ""}`}
                      onClick={() => setFbType(ft.id)}
                    >
                      {ft.label}
                    </button>
                  ))}
                </div>
                <div style={{ display: "flex", gap: 8 }}>
                  <input
                    ref={fbInputRef}
                    className="chat-input"
                    style={{ height: 34, fontSize: 12.5 }}
                    value={fbMsg}
                    onChange={(e) => setFbMsg(e.target.value)}
                    placeholder={
                      fbType === "question"
                        ? (hosted ? "问题将发送到当前 DSH 会话" : "基于本文和划选内容，向 @chief 提问…")
                        : "描述消化问题（将自动记录至 lessons/workflow/feedback_log.jsonl）…"
                    }
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.shiftKey) handleSubmitFeedback();
                    }}
                  />
                  <button className="btn primary sm" onClick={handleSubmitFeedback} disabled={fbBusy || !fbMsg.trim()}>
                    <Send size={12} /> {fbBusy ? "处理中…" : hosted && fbType === "question" ? "发送至 DSH" : "发送并记录"}
                  </button>
                </div>
                {receipt && <div role="status" className="rfc-result">{receipt}</div>}
                {fbResult && (
                  <div className="reader-fb-result">
                    <div className="small-muted">
                      ✅ 已记录 <code>{fbResult.id}</code>（<code>lessons/workflow/feedback_log.jsonl</code>）
                    </div>
                    {fbResult.answer && (
                      <div style={{ marginTop: 6, fontSize: 12.5, lineHeight: 1.55, color: "#0f172a" }}>
                        <strong>Chief ({fbResult.provider || "mock"})：</strong>
                        {fbResult.answer}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {summaryOpen && (
              <div className="reader-summary-panel">
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
                  <div>
                    <strong style={{ fontSize: 13 }}>本篇全部互动记录汇总（{paperInteractions.length} 条）</strong>
                    <div className="small-muted">
                      重消化时系统会自动把全部互动注入 <code>rough_read_packet.json</code> 与摘要修订提示词
                    </div>
                  </div>
                  {deriveSlug(selectedNode) && (
                    <button
                      className="btn primary sm"
                      onClick={handleReingestWithInteractions}
                      disabled={reingestBusy || paperInteractions.length === 0}
                    >
                      <RefreshCw size={12} /> {reingestBusy ? "提交中…" : `基于全部 ${paperInteractions.length} 条互动重消化升级`}
                    </button>
                  )}
                </div>
                {reingestNotice && <div className="provider-feedback ok">{reingestNotice}</div>}
                {paperInteractions.length === 0 ? (
                  <div className="small-muted">{hosted ? "选中正文即可问 DSH 或标疑。问答保存在左侧会话中。" : "在正文中划选任意段落，即可提问或标疑。"}</div>
                ) : (
                  <div className="reader-summary-list">
                    {paperInteractions.map((it) => (
                      <div key={it.id} className={`rs-item ${it.status === "fixed" ? "is-fixed" : ""}`}>
                        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                          <div style={{ display: "flex", gap: 5, alignItems: "center", flexWrap: "wrap" }}>
                            <span className="badge primary">{it.issue_type}</span>
                            <span className={`badge ${it.status === "fixed" ? "success" : "warn"}`}>
                              {it.status === "fixed" ? "已优化" : "待跟进"}
                            </span>
                            <span className="mono small-muted">{it.ts.slice(0, 16).replace("T", " ")}</span>
                          </div>
                          <button className="btn sm" onClick={() => handleToggleInteractionStatus(it)}>
                            <CheckCircle2 size={11} /> {it.status === "fixed" ? "重开" : "标记已优化"}
                          </button>
                        </div>
                        {it.quote && <div className="rs-quote">「{it.quote.slice(0, 140)}{it.quote.length > 140 ? "…" : ""}」</div>}
                        <div style={{ fontSize: 12.5, color: "#0f172a" }}>{it.message}</div>
                        {it.answer && (
                          <div className="rs-answer">
                            <strong>Chief ({it.provider || "mock"})：</strong>{it.answer}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            <div
              className="note-reader-body"
              onMouseUp={handleReaderMouseUp}
              onScroll={() => {
                if (selPopover && !popoverExpanded) setSelPopover(null);
              }}
            >
              <MarkdownView
                content={preview.content}
                figures={inspectorFigures}
                onWikilinkClick={(t) => handleWikilinkClick(t)}
                onImageClick={setLightboxFig}
              />

              {preview.related && preview.related.length > 0 && (
                <div className="card">
                  <div className="small-muted" style={{ marginBottom: 6 }}>关联知识节点（点击切换阅读）：</div>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                    {preview.related.map((rel) => (
                      <button
                        key={rel.id}
                        className="rel-chip"
                        onClick={() => setSelectedNodeId(rel.id)}
                      >
                        <span
                          className="obsidian-dot"
                          style={{ background: categoryColor(rel.category) }}
                        />
                        {rel.title}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {inspectorSources.length > 0 && (
                <div className="card">
                  <div className="small-muted" style={{ marginBottom: 6 }}>原始溯源（raw/ 硬只读）：</div>
                  <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                    {inspectorSources.map((s, idx) => (
                      <div key={`${s.ref}-${idx}`} className="mono" style={{ fontSize: 11, color: "#334155", wordBreak: "break-all" }}>
                        • {s.ref}{s.locator}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {otherPaperFigures.length > 0 && (
                <div className="card">
                  <div className="card-title" style={{ marginBottom: 8 }}>
                    <span>同论文其他图表（{otherPaperFigures.length} 张）</span>
                    <span className="small-muted" style={{ fontWeight: 400 }}>点击放大</span>
                  </div>
                  <div className="fig-gallery">
                    {otherPaperFigures.map((fig) => (
                      <button
                        key={fig.id}
                        className="fig-thumb-card"
                        onClick={() => setLightboxFig(fig)}
                        title={fig.caption}
                      >
                        <PaperImage src={fig.url} alt={fig.caption} loading="lazy" />
                        <div className="fig-thumb-meta">
                          {fig.source_page ? <strong>#p{fig.source_page} · </strong> : null}
                          {fig.caption}
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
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
