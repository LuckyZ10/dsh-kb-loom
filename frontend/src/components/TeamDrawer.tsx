import { Bot, X } from "lucide-react";
import type { BotStatus } from "../types";

interface Props {
  open: boolean;
  bots: BotStatus[];
  onClose: () => void;
}

export function TeamDrawer({ open, bots, onClose }: Props) {
  if (!open) return null;

  return (
    <section className="team-drawer" aria-label="幕后 Bot 团队">
      <div className="team-drawer-head">
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", minWidth: 0 }}>
          <Bot size={16} color="#2563eb" />
          <strong style={{ fontSize: 13.5 }}>幕后 Bot 团队（默认隐身）</strong>
          <span className="small-muted">
            日常交互仅由 Chief 统一转达；此处查看 6 个常驻 Bot 的路由模型、挂载 Skill 与运行日志。动态专家用完即毁，不污染此列表。
          </span>
        </div>
        <button className="btn sm" onClick={onClose} title="收起幕后团队">
          <X size={13} /> 收起
        </button>
      </div>

      <div className="team-drawer-grid">
      {bots.map((bot) => (
        <div key={bot.id} className={`bot-card ${bot.status === "running" ? "running" : ""}`}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 4 }}>
            <strong style={{ fontSize: 13 }}>{bot.name}</strong>
            <span
              className={`badge ${
                bot.status === "running"
                  ? "primary"
                  : bot.status === "done"
                    ? "success"
                    : bot.status === "waiting_human"
                      ? "warn"
                      : ""
              }`}
            >
              {bot.status}
            </span>
          </div>
          <div className="small-muted" style={{ marginBottom: 6 }}>{bot.role}</div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 4, marginBottom: 6 }}>
            <span className="badge mono">{bot.tier}: {bot.model}</span>
            {bot.skills.map((sk) => (
              <span key={sk} className="badge mono">{sk}</span>
            ))}
          </div>
          <div style={{ fontSize: 11.5, color: "#334155", marginBottom: 4 }}>
            最近动作：{bot.last_action}
          </div>
          {bot.logs.length > 0 && (
            <details>
              <summary className="small-muted" style={{ cursor: "pointer" }}>
                查看日志 ({bot.logs.length})
              </summary>
              <div className="mono" style={{ fontSize: 10.5, marginTop: 4, color: "#475569", lineHeight: 1.5 }}>
                {bot.logs.slice(-5).map((l, i) => (
                  <div key={i}>{l}</div>
                ))}
              </div>
            </details>
          )}
        </div>
      ))}
      </div>
    </section>
  );
}
