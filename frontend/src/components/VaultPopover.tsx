import { useEffect, useState } from "react";
import { FolderGit2, FolderInput, FolderSync, ShieldCheck, X } from "lucide-react";
import { api } from "../api";

interface Props {
  onSwitched: () => void;
}

function fmtBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

export function VaultPopover({ onSwitched }: Props) {
  const [open, setOpen] = useState(false);
  const [info, setInfo] = useState<{
    vault_path: string;
    name: string;
    file_count: number;
    size_bytes: number;
  } | null>(null);
  const [targetPath, setTargetPath] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const loadInfo = async () => {
    try {
      const res = await api.getVaultInfo();
      setInfo(res);
    } catch {
      // ignore cleanly
    }
  };

  useEffect(() => {
    loadInfo();
  }, []);

  const runAction = async (mode: "switch" | "migrate") => {
    const clean = targetPath.trim();
    if (!clean) {
      setMsg({ ok: false, text: "请输入目标知识库文件夹路径（例如 D:\\MyKB）" });
      return;
    }
    setBusy(true);
    setMsg(null);
    try {
      const res = await api.switchVault(clean, mode);
      await loadInfo();
      setTargetPath("");
      setMsg({
        ok: true,
        text:
          mode === "migrate"
            ? `已迁移并切换至 ${res.vault_path}（复制 ${res.copied_files} 个文件 · ${fmtBytes(res.copied_bytes)}，原目录已保留作备份）`
            : `已切换至 ${res.vault_path}（索引全采用相对路径，零重建秒开）`,
      });
      onSwitched();
    } catch (e) {
      setMsg({ ok: false, text: String(e).replace(/^Error:\s*/, "") });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="provider-popover-anchor">
      <button
        className="badge provider-badge-btn"
        onClick={() => {
          setOpen((o) => !o);
          if (!open) loadInfo();
        }}
        title={info?.vault_path ? `当前知识库：${info.vault_path}（点击切换或安全迁移）` : "点击管理知识库目录"}
      >
        <FolderGit2 size={11} />
        库: {info?.name || "加载中"}
      </button>

      {open && (
        <div className="provider-modal-backdrop" onClick={() => setOpen(false)}>
          <div className="provider-modal" style={{ maxWidth: 560 }} onClick={(e) => e.stopPropagation()}>
            <div className="provider-pop-head" style={{ paddingBottom: 10, borderBottom: "1px solid var(--border)" }}>
              <div>
                <strong style={{ fontSize: 15 }}>知识库存储目录（切换 / 安全迁移）</strong>
                <div className="small-muted" style={{ marginTop: 3, lineHeight: 1.5 }}>
                  <ShieldCheck size={12} color="#16a34a" style={{ verticalAlign: "-2px", marginRight: 4 }} />
                  SQLite 索引全部使用<strong>相对路径</strong>，换盘/同步/迁移后秒开；迁移仅复制校验，绝不删原目录。
                </div>
              </div>
              <button className="btn sm" onClick={() => setOpen(false)}>
                <X size={13} /> 关闭
              </button>
            </div>

            <div className="provider-connect-box">
              <div className="small-muted" style={{ marginBottom: 4 }}>当前知识库位置：</div>
              <div className="mono" style={{ fontSize: 12, padding: "7px 10px", background: "#fff", border: "1px solid var(--border)", borderRadius: 8, wordBreak: "break-all" }}>
                {info?.vault_path || "读取中…"}
              </div>
              {info && (
                <div className="small-muted" style={{ marginTop: 6 }}>
                  共 <strong>{info.file_count}</strong> 个文件 · <strong>{fmtBytes(info.size_bytes)}</strong>（含 <code>raw/</code>、<code>wiki/</code>、<code>assets/</code>、<code>.index/</code>）
                </div>
              )}
            </div>

            <div className="provider-connect-box">
              <label className="pf-field">
                <span>目标知识库文件夹路径</span>
                <input
                  value={targetPath}
                  onChange={(e) => setTargetPath(e.target.value)}
                  placeholder="例如 D:\MyKB 或 C:\Users\you\Sync\KB-Loom"
                />
              </label>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 10 }}>
                <button className="btn sm" onClick={() => runAction("switch")} disabled={busy}>
                  <FolderInput size={13} /> {busy ? "处理中…" : "切换到此目录（不搬文件）"}
                </button>
                <button className="btn primary sm" onClick={() => runAction("migrate")} disabled={busy}>
                  <FolderSync size={13} /> {busy ? "迁移校验中…" : "复制迁移并切换（保留原备份）"}
                </button>
              </div>
            </div>

            {msg && <div className={`provider-feedback ${msg.ok ? "ok" : "err"}`}>{msg.text}</div>}
          </div>
        </div>
      )}
    </div>
  );
}
