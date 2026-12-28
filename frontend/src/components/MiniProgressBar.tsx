import { Activity, AlertTriangle, CheckCircle2, Play, Sparkles } from "lucide-react";
import type { LiveEvent } from "../types";

interface Props {
  runId: string | null;
  pipeline: string;
  status: string;
  events: LiveEvent[];
  onOpenTrace: () => void;
  onResume?: () => void;
}

export function MiniProgressBar({ runId, pipeline, status, events, onOpenTrace, onResume }: Props) {
  if (!runId) return null;

  const latest = events[events.length - 1];
  const doneCount = events.filter((e) => e.type === "step_done" || e.type === "run_end").length;
  const pct = status === "done" ? 100 : Math.min(92, Math.max(12, Math.round((doneCount / 6) * 100)));

  const cls =
    status === "waiting_human"
      ? "mini-progress waiting"
      : status === "done"
        ? "mini-progress done"
        : status === "error"
          ? "mini-progress error"
          : "mini-progress";

  return (
    <div className={cls}>
      <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
        {status === "waiting_human" ? (
          <AlertTriangle size={15} color="#d97706" />
        ) : status === "done" ? (
          <CheckCircle2 size={15} color="#16a34a" />
        ) : (
          <Activity size={15} color="#2563eb" />
        )}
        <span className="badge primary mono">{pipeline}</span>
        <strong style={{ whiteSpace: "nowrap" }}>
          {status === "waiting_human"
            ? "等待人工裁定"
            : status === "done"
              ? "运行完成"
              : status === "error"
                ? "异常中断"
                : "后台执行中"}
        </strong>
        <span
          className="small-muted"
          style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
        >
          {latest?.callout || `run_id: ${runId}`}
        </span>
      </div>

      <div style={{ display: "flex", alignItems: "center", gap: 10, flexShrink: 0 }}>
        <div className="progress-track">
          <div className="progress-fill" style={{ width: `${pct}%` }} />
        </div>
        <span className="mono" style={{ fontSize: 11.5 }}>{pct}%</span>
        {status === "error" && onResume && (
          <button className="btn sm warn" onClick={onResume}>
            <Play size={12} /> Resume 续跑
          </button>
        )}
        <button className="btn sm primary" onClick={onOpenTrace}>
          <Sparkles size={12} /> 展开实时管线
        </button>
      </div>
    </div>
  );
}
