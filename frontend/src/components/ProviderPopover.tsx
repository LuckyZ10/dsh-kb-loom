import { useEffect, useState } from "react";
import { Check, Cpu, KeyRound, Plug, RefreshCw, ShieldCheck, Trash2, X } from "lucide-react";
import { api } from "../api";
import type { BotRouteItem, ProviderInfo, ProvidersResponse } from "../types";

interface Props {
  runMode: string;
  activeProviderId: string;
  onChanged: () => void;
}

export function ProviderPopover({ runMode, activeProviderId, onChanged }: Props) {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [data, setData] = useState<ProvidersResponse | null>(null);

  // Connect form state
  const [formPid, setFormPid] = useState("deepseek");
  const [apiKeyInput, setApiKeyInput] = useState("");
  const [baseUrlInput, setBaseUrlInput] = useState("https://api.deepseek.com/v1");

  // Draft per-bot model routing state (including reasoning_effort)
  const [draftRoutes, setDraftRoutes] = useState<
    Record<string, { provider_id: string; model: string; reasoning_effort: string }>
  >({});
  const [feedback, setFeedback] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  const loadProviders = async (probe = false) => {
    setLoading(true);
    try {
      const res = await api.getProviders(probe);
      setData(res);
      const draft: Record<string, { provider_id: string; model: string; reasoning_effort: string }> = {};
      (res.bot_routes || []).forEach((br) => {
        draft[br.bot_id] = {
          provider_id: br.provider_id,
          model: br.model,
          reasoning_effort: br.reasoning_effort || "",
        };
      });
      setDraftRoutes(draft);
    } catch (err) {
      setFeedback({ kind: "err", text: `加载失败：${String(err)}` });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (open) loadProviders(false);
  }, [open]);

  const providers = data?.providers || [];
  const connectedProviders = providers.filter((p) => p.configured);
  const selectedFormSpec: ProviderInfo | undefined = providers.find((p) => p.id === formPid);

  const handleFormProviderChange = (pid: string) => {
    setFormPid(pid);
    const spec = providers.find((p) => p.id === pid);
    setBaseUrlInput(spec?.base_url || "");
    setApiKeyInput("");
    setFeedback(null);
  };

  const handleConnect = async () => {
    setLoading(true);
    setFeedback(null);
    try {
      const res = await api.connectProvider({
        provider_id: formPid,
        api_key: apiKeyInput,
        base_url: baseUrlInput,
      });
      setApiKeyInput(""); // Immediately clear key input from React state
      await loadProviders(false);
      onChanged();
      setFeedback({
        kind: "ok",
        text: res.warning
          ? `已连接 ${res.label}（${res.warning}）`
          : `已连接 ${res.label}，自动拉取 ${res.models.length} 个最新模型！现在可在下方分配给各 Bot。`,
      });
    } catch (err) {
      setFeedback({ kind: "err", text: `连接失败：${String(err)}` });
    } finally {
      setLoading(false);
    }
  };

  const handleDisconnect = async (pid: string) => {
    setLoading(true);
    setFeedback(null);
    try {
      await api.disconnectProvider(pid);
      await loadProviders(false);
      onChanged();
      setFeedback({ kind: "ok", text: `已断开 ${pid} 并从内存清除凭证` });
    } catch (err) {
      setFeedback({ kind: "err", text: `断开失败：${String(err)}` });
    } finally {
      setLoading(false);
    }
  };

  const handleBulkAssign = (pid: string) => {
    const spec = providers.find((p) => p.id === pid);
    const next: Record<string, { provider_id: string; model: string; reasoning_effort: string }> = {};
    (data?.bot_routes || []).forEach((br) => {
      if (pid === "mock") {
        next[br.bot_id] = { provider_id: "mock", model: br.model, reasoning_effort: "" };
      } else if (spec) {
        const defaultModel =
          br.tier === "strong"
            ? spec.models[1] || spec.models[0] || ""
            : spec.models[0] || "";
        const defaultEffort = br.tier === "strong" ? "high" : "";
        next[br.bot_id] = { provider_id: pid, model: defaultModel, reasoning_effort: defaultEffort };
      }
    });
    setDraftRoutes(next);
  };

  const handleSaveBotRoutes = async () => {
    setLoading(true);
    setFeedback(null);
    try {
      await api.updateBotRoutes(draftRoutes);
      await loadProviders(false);
      onChanged();
      setFeedback({ kind: "ok", text: "已保存各工艺 Bot 模型分配并实时生效！" });
    } catch (err) {
      setFeedback({ kind: "err", text: `保存失败：${String(err)}` });
    } finally {
      setLoading(false);
    }
  };

  const modelsForProvider = (pid: string): string[] => {
    if (pid === "mock") return ["deepseek-chat", "deepseek-reasoner", "gpt-4o-mini"];
    return providers.find((p) => p.id === pid)?.models || [];
  };

  const effortsForModel = (pid: string, model: string): string[] => {
    const known = providers.find((p) => p.id === pid)?.model_efforts?.[model];
    if (known && known.length > 0) return known;
    return ["none", "low", "medium", "high", "xhigh", "max"];
  };

  return (
    <div className="provider-popover-anchor">
      <button
        className={`badge provider-badge-btn ${runMode === "live" ? "success" : "warn"}`}
        onClick={() => setOpen((o) => !o)}
        title="点击填写 API Key 连接多家供应商、拉取最新模型，并分配给不同工艺的 Bot"
      >
        <Cpu size={11} />
        {runMode === "live" ? `LLM: ${activeProviderId}` : "mock · 未接 LLM"}
      </button>

      {open && (
        <div className="provider-modal-backdrop" onClick={() => setOpen(false)}>
          <div className="provider-modal" onClick={(e) => e.stopPropagation()}>
            <div className="provider-pop-head" style={{ paddingBottom: 10, borderBottom: "1px solid var(--border)" }}>
              <div>
                <strong style={{ fontSize: 15 }}>供应商连接与 Per-Bot 模型分配</strong>
                <div className="small-muted" style={{ display: "flex", alignItems: "center", gap: 4, marginTop: 2 }}>
                  <ShieldCheck size={12} color="#16a34a" />
                  API Key <strong>绝不落盘</strong>；Bot 分配偏好自动记忆至 <code>_meta/bot_routes.json</code>。将 Key 设为系统环境变量（如 <code>ZHIPU_API_KEY</code>）即可重启更新不丢失。
                </div>
              </div>
              <div style={{ display: "flex", gap: 6, flexShrink: 0 }}>
                <button className="btn sm" onClick={() => loadProviders(true)} disabled={loading}>
                  <RefreshCw size={12} /> 重测本机
                </button>
                <button className="btn sm" onClick={() => setOpen(false)}>
                  <X size={13} /> 关闭
                </button>
              </div>
            </div>

            {/* Section 1: Select provider & enter API Key */}
            <div className="provider-connect-box">
              <div className="card-title" style={{ marginBottom: 8 }}>
                <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                  <KeyRound size={13} color="#2563eb" /> 1. 选择供应商并填入 API Key（自动拉取最新模型）
                </span>
              </div>

              {data?.dsh_sync?.ok && data.dsh_sync.synced_models_count > 0 && (
                <div className="provider-feedback ok" style={{ marginBottom: 8, fontSize: 11.5 }}>
                  已只读感知本地 <strong>dsh ({data.dsh_sync.profile} profile)</strong>：自动同步{" "}
                  <strong>{data.dsh_sync.providers_count}</strong> 个兼容网关 ·{" "}
                  <strong>{data.dsh_sync.synced_models_count}</strong> 个模型（不读取密钥文件）
                  {data.dsh_sync.unsupported.length > 0 && (
                    <span style={{ color: "#475569" }}>
                      ；另有 {data.dsh_sync.unsupported.length} 组非 OpenAI-Chat 协议（
                      {data.dsh_sync.unsupported.map((u) => u.api).join(" / ")}）待后续适配
                    </span>
                  )}
                </div>
              )}

              <div className="provider-form-grid">
                <label className="pf-field">
                  <span>供应商</span>
                  <select value={formPid} onChange={(e) => handleFormProviderChange(e.target.value)}>
                    {providers.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.label} {p.configured ? "✓" : ""}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="pf-field">
                  <span>Base URL（可改 Token Plan）</span>
                  <input
                    value={baseUrlInput}
                    onChange={(e) => setBaseUrlInput(e.target.value)}
                    placeholder="https://api.example.com/v1"
                  />
                </label>

                {selectedFormSpec?.kind !== "local" && (
                  <label className="pf-field">
                    <span>API Key（密码掩码）</span>
                    <input
                      type="password"
                      value={apiKeyInput}
                      onChange={(e) => setApiKeyInput(e.target.value)}
                      placeholder={
                        selectedFormSpec?.configured
                          ? "已连接（留空可仅重拉模型列表）"
                          : `填入 ${selectedFormSpec?.expected_key_envs[0] || "API Key"}`
                      }
                    />
                  </label>
                )}

                <button
                  className="btn primary sm"
                  style={{ alignSelf: "flex-end", height: 32, whiteSpace: "nowrap" }}
                  onClick={handleConnect}
                  disabled={loading}
                >
                  <Plug size={12} /> {loading ? "拉取中…" : "连接并拉取最新模型"}
                </button>
              </div>

              {/* Connected providers strip */}
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 10, alignItems: "center" }}>
                <span className="small-muted">已连接：</span>
                {connectedProviders.length === 0 ? (
                  <span className="badge">暂无（当前为 mock 演示模式）</span>
                ) : (
                  connectedProviders.map((cp) => (
                    <span key={cp.id} className="badge success" style={{ gap: 5 }}>
                      <span className="obsidian-dot dot-green" />
                      {cp.label} · {cp.models.length} 模型
                      {cp.key_source === "runtime" && (
                        <button
                          style={{ background: "none", border: "none", cursor: "pointer", padding: 0, color: "#166534", display: "inline-flex" }}
                          onClick={() => handleDisconnect(cp.id)}
                          title="从内存断开并清除 Key"
                        >
                          <Trash2 size={11} />
                        </button>
                      )}
                    </span>
                  ))
                )}
              </div>
            </div>

            {feedback && (
              <div className={`provider-feedback ${feedback.kind}`}>{feedback.text}</div>
            )}

            {/* Section 2: Per-Bot Model Assignment Matrix */}
            <div className="provider-connect-box">
              <div className="card-title" style={{ marginBottom: 8 }}>
                <span>2. 为不同工艺的 Bot 分配模型（可混用多家已连接供应商）</span>
                <div style={{ display: "flex", gap: 5, flexWrap: "wrap" }}>
                  <button className="btn sm" onClick={() => handleBulkAssign("mock")}>
                    全部设为 mock
                  </button>
                  {connectedProviders.map((cp) => (
                    <button key={cp.id} className="btn sm" onClick={() => handleBulkAssign(cp.id)}>
                      全用 {cp.id}
                    </button>
                  ))}
                </div>
              </div>

              <div className="bot-matrix">
                <div className="bot-matrix-row bot-matrix-head">
                  <span>Bot 角色</span>
                  <span>供应商</span>
                  <span>模型</span>
                  <span>思考强度</span>
                </div>
                {(data?.bot_routes || []).map((br: BotRouteItem) => {
                  const cur = draftRoutes[br.bot_id] || {
                    provider_id: br.provider_id,
                    model: br.model,
                    reasoning_effort: br.reasoning_effort || "",
                  };
                  const availModels = modelsForProvider(cur.provider_id);
                  const availEfforts = effortsForModel(cur.provider_id, cur.model);
                  return (
                    <div key={br.bot_id} className="bot-matrix-row">
                      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                        <strong style={{ fontSize: 12.5 }}>{br.label}</strong>
                        <span className="badge mono" style={{ fontSize: 10 }}>{br.tier}</span>
                      </div>

                      <select
                        value={cur.provider_id}
                        onChange={(e) => {
                          const nextPid = e.target.value;
                          const ms = modelsForProvider(nextPid);
                          setDraftRoutes((prev) => ({
                            ...prev,
                            [br.bot_id]: { provider_id: nextPid, model: ms[0] || "", reasoning_effort: "" },
                          }));
                        }}
                      >
                        <option value="mock">mock（演示）</option>
                        {connectedProviders.map((cp) => (
                          <option key={cp.id} value={cp.id}>
                            {cp.label}
                          </option>
                        ))}
                      </select>

                      <select
                        value={cur.model}
                        onChange={(e) =>
                          setDraftRoutes((prev) => ({
                            ...prev,
                            [br.bot_id]: { ...cur, model: e.target.value },
                          }))
                        }
                      >
                        {availModels.map((m) => (
                          <option key={m} value={m}>{m}</option>
                        ))}
                      </select>

                      <select
                        value={cur.reasoning_effort}
                        onChange={(e) =>
                          setDraftRoutes((prev) => ({
                            ...prev,
                            [br.bot_id]: { ...cur, reasoning_effort: e.target.value },
                          }))
                        }
                        title="留空则跟随供应商默认，仅显式选择时下发 reasoning_effort"
                      >
                        <option value="">默认</option>
                        {availEfforts.map((ef) => (
                          <option key={ef} value={ef}>
                            {ef === "none" ? "off" : ef}
                          </option>
                        ))}
                      </select>
                    </div>
                  );
                })}
              </div>

              <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 10 }}>
                <button className="btn primary sm" onClick={handleSaveBotRoutes} disabled={loading}>
                  <Check size={13} /> 保存 Bot 模型分配
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
