import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Background,
  Controls,
  Handle,
  MarkerType,
  Position,
  ReactFlow,
  type Edge,
  type Node,
  type NodeChange,
  type NodeProps,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { ChevronDown, ChevronRight, Maximize2, Pause, Play, RotateCcw, SkipBack, SkipForward } from "lucide-react";
import type { DeepDivePayload, LiveEvent, NodeStatus, RunSummary, TopologyEdge, TopologyNode } from "../types";

const ORDER_COLORS: Record<number, { color: string; badge: string }> = {
  1: { color: "#2563eb", badge: "①" },
  2: { color: "#ea580c", badge: "②" },
  3: { color: "#16a34a", badge: "③" },
  4: { color: "#7c3aed", badge: "④" },
};

const COLLAPSED_W = 198;
const EXPANDED_W = 316;
const HORIZ_GAP = 96;

interface TraceNodeData extends Record<string, unknown> {
  label: string;
  sub: string;
  lane: string;
  status: NodeStatus;
  callout?: string;
  isActive: boolean;
  deepDive?: DeepDivePayload;
  expanded: boolean;
  onToggleExpand: (id: string) => void;
}

function TraceNode({ id, data }: NodeProps<Node<TraceNodeData>>) {
  return (
    <div
      className={`trace-node ${data.status} ${data.lane === "swarm" ? "swarm-lane" : ""} ${data.expanded ? "is-expanded" : ""}`}
    >
      <Handle type="target" position={Position.Left} className="trace-handle" />
      {data.isActive && data.callout && <div className="trace-callout">{data.callout}</div>}

      <div className="trace-card-head">
        <strong className="trace-card-title">{data.label}</strong>
        <span
          className={`badge trace-status-badge ${
            data.status === "running"
              ? "primary"
              : data.status === "done"
                ? "success"
                : data.status === "waiting_human"
                  ? "warn"
                  : data.status === "error"
                    ? "danger"
                    : ""
          }`}
        >
          {data.status}
        </span>
      </div>
      <div className="trace-card-sub">{data.sub}</div>

      {data.deepDive && (
        <div className="trace-dd-wrap">
          <button
            className="trace-dd-btn"
            onClick={(e) => {
              e.stopPropagation();
              data.onToggleExpand(id);
            }}
          >
            <span>🔍 详情 / 幕后原理</span>
            {data.expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
          </button>
          {data.expanded && (
            <div className="deep-dive-box">
              <div className="dd-title">{data.deepDive.title}</div>
              <div className="dd-summary">{data.deepDive.summary}</div>
              {data.deepDive.code && <pre className="mono dd-pre">{data.deepDive.code}</pre>}
            </div>
          )}
        </div>
      )}
      <Handle type="source" position={Position.Right} className="trace-handle" />
    </div>
  );
}

const nodeTypes = { traceNode: TraceNode };

interface Props {
  runId: string | null;
  events: LiveEvent[];
  runs: RunSummary[];
  onSelectRun: (runId: string) => void;
  onArbitrate: (runId: string, decision: "approve" | "skip") => void;
  onResume: (runId: string) => void;
}

export function LivePipelineView({ runId, events, runs, onSelectRun, onArbitrate, onResume }: Props) {
  const [replayMode, setReplayMode] = useState(false);
  const [cursor, setCursor] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [expandedNodes, setExpandedNodes] = useState<Record<string, boolean>>({});
  // User drag offsets relative to elastic auto-layout so dragging stays smooth & survives expansions!
  const [dragOffsets, setDragOffsets] = useState<Record<string, { dx: number; dy: number }>>({});

  useEffect(() => {
    setDragOffsets({});
    setExpandedNodes({});
  }, [runId]);

  useEffect(() => {
    if (!replayMode) {
      setCursor(events.length);
    }
  }, [events.length, replayMode]);

  useEffect(() => {
    if (!playing) return;
    if (cursor >= events.length) {
      setPlaying(false);
      return;
    }
    const timer = window.setTimeout(() => {
      setCursor((c) => Math.min(events.length, c + 1));
    }, 850);
    return () => window.clearTimeout(timer);
  }, [playing, cursor, events.length]);

  const toggleExpand = useCallback((id: string) => {
    setExpandedNodes((prev) => ({ ...prev, [id]: !prev[id] }));
  }, []);

  const visibleEvents = useMemo(
    () => (replayMode ? events.slice(0, Math.max(1, cursor)) : events),
    [events, replayMode, cursor]
  );

  const topology = useMemo(() => {
    const startEv = events.find((e) => e.type === "run_start" && e.extra?.topology);
    if (!startEv) return { nodes: [] as TopologyNode[], edges: [] as TopologyEdge[] };
    return startEv.extra.topology as { nodes: TopologyNode[]; edges: TopologyEdge[] };
  }, [events]);

  // Compute elastic auto-layout positions (with 2D push-apart when cards expand!)
  const autoPositions = useMemo(() => {
    const pos: Record<string, { x: number; y: number }> = {};
    if (topology.nodes.length === 0) return pos;

    // Group nodes into ordered X columns
    const distinctXs = Array.from(new Set(topology.nodes.map((n) => n.x))).sort((a, b) => a - b);
    const colX: Record<number, number> = {};
    let cursorX = 36;
    for (const origX of distinctXs) {
      colX[origX] = cursorX;
      const colNodes = topology.nodes.filter((n) => n.x === origX);
      const anyExpanded = colNodes.some((n) => expandedNodes[n.id]);
      cursorX += (anyExpanded ? EXPANDED_W : COLLAPSED_W) + HORIZ_GAP;
    }

    // Within each column, push lower nodes vertically when upper node expands
    for (const origX of distinctXs) {
      const colNodes = topology.nodes.filter((n) => n.x === origX).sort((a, b) => a.y - b.y);
      let extraY = 0;
      for (const n of colNodes) {
        pos[n.id] = { x: colX[origX], y: n.y + extraY };
        if (expandedNodes[n.id]) extraY += 185;
      }
    }
    return pos;
  }, [topology.nodes, expandedNodes]);

  const derived = useMemo(() => {
    const statusMap: Record<string, NodeStatus> = {};
    const calloutMap: Record<string, string> = {};
    const deepDiveMap: Record<string, DeepDivePayload> = {};
    const activeEdgeIds = new Set<string>();
    let latestNodeId: string | null = null;
    let totalIn = 0;
    let totalCached = 0;
    let waitingHumanEv: LiveEvent | null = null;
    let hasError = false;

    for (const n of topology.nodes) {
      statusMap[n.id] = "pending";
    }
    for (const ev of visibleEvents) {
      if (ev.node_id) {
        latestNodeId = ev.node_id;
        if (ev.status) statusMap[ev.node_id] = ev.status;
        if (ev.callout) calloutMap[ev.node_id] = ev.callout;
        if (ev.deep_dive) deepDiveMap[ev.node_id] = ev.deep_dive;
      }
      if (ev.edge?.id) {
        activeEdgeIds.add(ev.edge.id);
      }
      if (ev.metrics && ev.type !== "run_end") {
        totalIn += ev.metrics.in_tokens || 0;
        totalCached += ev.metrics.cached_tokens || 0;
      }
      if (ev.type === "need_human") waitingHumanEv = ev;
      if (ev.type === "human_decision") waitingHumanEv = null;
      if (ev.type === "error") hasError = true;
    }

    const rfNodes: Node<TraceNodeData>[] = topology.nodes.map((n) => {
      const base = autoPositions[n.id] || { x: n.x, y: n.y };
      const off = dragOffsets[n.id] || { dx: 0, dy: 0 };
      return {
        id: n.id,
        type: "traceNode",
        position: { x: base.x + off.dx, y: base.y + off.dy },
        data: {
          label: n.label,
          sub: n.sub,
          lane: n.lane,
          status: statusMap[n.id] || "pending",
          callout: calloutMap[n.id],
          isActive: n.id === latestNodeId,
          deepDive: deepDiveMap[n.id],
          expanded: Boolean(expandedNodes[n.id]),
          onToggleExpand: toggleExpand,
        },
      };
    });

    const nodeIndex = new Map(topology.nodes.map((n, i) => [n.id, i]));
    const rfEdges: Edge[] = topology.edges.map((e) => {
      const active = activeEdgeIds.has(e.id);
      const styleMeta = ORDER_COLORS[e.order] || ORDER_COLORS[1];
      const isBackEdge = (nodeIndex.get(e.source) ?? 0) > (nodeIndex.get(e.target) ?? 0);
      return {
        id: e.id,
        source: e.source,
        target: e.target,
        type: "smoothstep",
        label: `${styleMeta.badge} ${e.label}`,
        labelStyle: { fontSize: 10.5, fontWeight: 600, fill: active ? styleMeta.color : "#64748b" },
        labelBgStyle: { fill: "#ffffff", fillOpacity: 0.94, stroke: active ? styleMeta.color : "#e2e8f0", strokeWidth: 0.8 },
        labelBgPadding: [5, 3] as [number, number],
        labelBgBorderRadius: 6,
        animated: active,
        style: {
          stroke: active ? styleMeta.color : "#cbd5e1",
          strokeWidth: active ? 2.2 : 1.5,
          strokeDasharray: isBackEdge ? "5 4" : active ? "6 4" : undefined,
        },
        markerEnd: {
          type: MarkerType.ArrowClosed,
          color: active ? styleMeta.color : "#cbd5e1",
        },
      };
    });

    return { rfNodes, rfEdges, totalIn, totalCached, waitingHumanEv, hasError };
  }, [topology, visibleEvents, expandedNodes, autoPositions, dragOffsets, toggleExpand]);

  const handleNodesChange = useCallback(
    (changes: NodeChange<Node<TraceNodeData>>[]) => {
      setDragOffsets((prev) => {
        let next = prev;
        for (const ch of changes) {
          if (ch.type === "position" && ch.position) {
            const base = autoPositions[ch.id];
            if (!base) continue;
            if (next === prev) next = { ...prev };
            next[ch.id] = { dx: ch.position.x - base.x, dy: ch.position.y - base.y };
          }
        }
        return next;
      });
    },
    [autoPositions]
  );

  const latestEv = visibleEvents[visibleEvents.length - 1];
  const hitRate = derived.totalIn > 0 ? Math.round((derived.totalCached / derived.totalIn) * 100) : 0;

  return (
    <div className="rf-view-wrap">
      <div className="rf-toolbar">
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <strong style={{ fontSize: 13.5 }}>视图 B · 实时管线（弹性防撞 + 自由拖拽 + 回放）</strong>
          <select
            className="btn sm"
            value={runId || ""}
            onChange={(e) => {
              if (e.target.value) {
                setReplayMode(false);
                setPlaying(false);
                onSelectRun(e.target.value);
              }
            }}
          >
            <option value="">选择运行记录...</option>
            {runs.map((r) => (
              <option key={r.run_id} value={r.run_id}>
                [{r.pipeline}] {r.run_id} ({r.status})
              </option>
            ))}
          </select>
          <span className="badge mono">① 蓝 · ② 橙 · ③ 绿 · ④ 紫</span>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <button
            className="btn sm"
            onClick={() => {
              setDragOffsets({});
              setExpandedNodes({});
            }}
            title="清空手动拖拽偏移并收起全部详情卡片"
          >
            <Maximize2 size={12} /> 复位排版
          </button>
          <button
            className={`btn sm ${!replayMode ? "primary" : ""}`}
            onClick={() => {
              setReplayMode(false);
              setPlaying(false);
              setCursor(events.length);
            }}
          >
            实时模式
          </button>
          <button
            className={`btn sm ${replayMode ? "primary" : ""}`}
            disabled={events.length === 0}
            onClick={() => {
              setReplayMode(true);
              setPlaying(false);
              setCursor(1);
            }}
          >
            <RotateCcw size={12} /> 回放模式 ({Math.min(cursor, events.length)}/{events.length})
          </button>
          {replayMode && (
            <>
              <button className="btn sm" onClick={() => setCursor((c) => Math.max(1, c - 1))}>
                <SkipBack size={12} />
              </button>
              <button
                className="btn sm primary"
                onClick={() => {
                  if (cursor >= events.length) setCursor(1);
                  setPlaying((p) => !p);
                }}
              >
                {playing ? <Pause size={12} /> : <Play size={12} />}
              </button>
              <button className="btn sm" onClick={() => setCursor((c) => Math.min(events.length, c + 1))}>
                <SkipForward size={12} />
              </button>
            </>
          )}
        </div>
      </div>

      <div className="rf-body">
        <div className="rf-canvas trace-flow-canvas">
          {derived.rfNodes.length === 0 ? (
            <div style={{ padding: 32 }} className="small-muted">
              当前暂无选中管线。请回到「Chief 主入口」点击「一键导入示例 PDF」或拖拽文件触发运行。
            </div>
          ) : (
            <ReactFlow
              nodes={derived.rfNodes}
              edges={derived.rfEdges}
              nodeTypes={nodeTypes}
              onNodesChange={handleNodesChange}
              nodesDraggable
              fitView
              fitViewOptions={{ padding: 0.24 }}
            >
              <Background gap={20} color="#e2e8f0" />
              <Controls />
            </ReactFlow>
          )}
        </div>

        <aside className="rf-inspector">
          <div className="card">
            <h3 className="card-title">
              <span>可观测账本（Trace Metrics）</span>
              <span className="badge success">缓存 {hitRate}%</span>
            </h3>
            <div className="small-muted">
              输入 Token：<strong className="mono">{derived.totalIn}</strong> ｜ 命中缓存：
              <strong className="mono">{derived.totalCached}</strong>
            </div>
            {derived.hasError && runId && (
              <button className="btn sm warn" style={{ marginTop: 8 }} onClick={() => onResume(runId)}>
                <Play size={12} /> 从断点 Resume 续跑
              </button>
            )}
          </div>

          {derived.waitingHumanEv && runId && (
            <div className="evidence-card" style={{ marginTop: 0 }}>
              <strong>⏸ 节点暂停等待人工裁定（need_human）</strong>
              <div style={{ margin: "6px 0" }}>{derived.waitingHumanEv.callout}</div>
              {derived.waitingHumanEv.evidence.map((ev, i) => (
                <div key={i} className="mono" style={{ fontSize: 10.5, marginBottom: 4 }}>
                  • {ev.ref}: {ev.excerpt}
                </div>
              ))}
              <div style={{ display: "flex", gap: 6, marginTop: 8 }}>
                <button className="btn sm success" onClick={() => onArbitrate(runId, "approve")}>
                  批准修复 + Lesson
                </button>
                <button className="btn sm" onClick={() => onArbitrate(runId, "skip")}>
                  跳过
                </button>
              </div>
            </div>
          )}

          <div className="card" style={{ flex: 1, minHeight: 0, overflowY: "auto" }}>
            <h3 className="card-title">
              <span>当前事件信封（SSE / JSONL）</span>
              <span className="badge mono">seq #{latestEv?.seq ?? 0}</span>
            </h3>
            <pre
              className="mono"
              style={{
                margin: 0,
                fontSize: 10.5,
                background: "#0f172a",
                color: "#e2e8f0",
                padding: 8,
                borderRadius: 8,
                whiteSpace: "pre-wrap",
                wordBreak: "break-all",
                maxHeight: 360,
                overflowY: "auto",
              }}
            >
              {latestEv ? JSON.stringify(latestEv, null, 2) : "// 等待事件流..."}
            </pre>
          </div>
        </aside>
      </div>
    </div>
  );
}
