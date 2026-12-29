<div align="center">

<img src="docs/assets/hero-banner.jpg" alt="dsh-kb-loom Hero Banner" width="100%" style="border-radius: 14px;" />

# dsh-kb-loom

**Weave papers, whole figures/tables, and live Q&A into a self-evolving knowledge constellation on DeepSeek Harness (`dsh`).**

将零散论文、完整图表/表格、划选问答与课程微课，**编织成一张活体知识星系**（零 Fork 挂载至 `dsh`）。

![Version](https://img.shields.io/badge/version-v0.2.6-2563eb?style=flat-square)
![Plugin](https://img.shields.io/badge/dsh-Zero--Fork_Plugin-7c3aed?style=flat-square)
![Local First](https://img.shields.io/badge/storage-Local_First_SQLite-16a34a?style=flat-square)
![Security](https://img.shields.io/badge/secrets-Env_Only_Zero_Disk-0f766e?style=flat-square)
![Python](https://img.shields.io/badge/Python-3.11+-3776ab?style=flat-square)
![License](https://img.shields.io/badge/License-Apache--2.0-orange?style=flat-square)

*Inspired by Andrej Karpathy's LLM Wiki & structured harness-learning workflows.*

</div>

---

## ⚡ 3 种极简安装方式（任选其一）

### 方式 1 · Windows 免安装成品（最丝滑，**连 Python 都不用装**）⭐
1. 前往 **[Releases · v0.2.6](https://github.com/LuckyZ10/dsh-kb-loom/releases/latest)** 下载 **`kb-loom.exe`** 并双击运行（自动在浏览器打开工作台，默认知识库 `$HOME\KB-Loom`）；
2. 在 `dsh` → **插件 → 发现 → 添加索引源** 粘贴下面地址即可一键装入 `/kb` 与 `kb_chief`：
```text
https://raw.githubusercontent.com/LuckyZ10/dsh-kb-loom/main/index.json
```

### 方式 2 · `dsh` 索引源 / 一行命令添加插件（装完敲 `/kb` 自动无黑框拉起后端）
- 图形界面：**插件 → 发现 → 添加索引源** → 粘贴 `https://raw.githubusercontent.com/LuckyZ10/dsh-kb-loom/main/index.json`
- 命令行：`dsh plugin --profile web add "github:LuckyZ10/dsh-kb-loom#main"`

> `index.js` 内置 `ensureBackendRunning()`：首次调用 `/kb` 或 `kb_chief` 时会自动探活并在后台静默拉起本地后端（无黑框闪烁），卸载插件时自动回收自己拉起的子进程。

### 方式 3 · 源码一键脚本（开发者 / 离线自定义）
```powershell
git clone --depth 1 https://github.com/LuckyZ10/dsh-kb-loom.git
cd dsh-kb-loom
.\install.ps1          # 依赖已装齐自动秒跳 pip；可加 -VaultPath "D:\MyKB" / -Port 18766 / -SkipDsh
.\start.ps1
```

### 命名对照（方便在 Plugins 面板与日志中识别）
| 标识 | 名称 | 说明 |
| --- | --- | --- |
| 仓库 / 根包 | `dsh-kb-loom` | GitHub 开源仓库与产品名 |
| Loader 条目 `id` | `karpathy-kb` | `cordis.patch.yml` 中的插件 ID（入口 `plugins/karpathy-kb/index.js`） |
| 对话工具 / 命令 | `kb_chief` / `/kb` | 单出口工具与原生斜杠命令 |
| 默认端口 / 目录 | `18765` / `$HOME\KB-Loom` | 可通过 `-Port` 与 `-VaultPath` 或顶栏「`库: ...`」随时修改 |

---

## 📸 实拍界面预览

| 划选就地浮窗问答 & 矢量 `Figure / Table` 角标 | `paper-tutor` 四层 React Flow 可通关微课 |
| :---: | :---: |
| <img src="docs/assets/inline-qa.png" alt="划选就地问答与图表角标" width="100%" /> | <img src="docs/assets/course-mode.png" alt="四层论文课程树" width="100%" /> |
| 选中任意段落正旁展开问答/标疑卡片，悬停 `Table N`/`Figure N` 浮出原图 | 一键把单篇论文拆为 L1–L4 关卡，附一页速查 `SUMMARY.md` 与通关追踪 |

---

## 🧭 架构全景

```mermaid
flowchart LR
  subgraph Entry["统一入口（Zero-Fork）"]
    DSH["dsh 对话框<br/>/kb · kb_chief"]
    WEB["本地 Web 工作台<br/>http://127.0.0.1:18765"]
  end

  subgraph Engine["多 Bot 协作流水线"]
    C["Chief 总管"]
    B1["Ingest · 整图/整表提取"]
    B2["Wiki · 11 项结构摘要与双链"]
    B3["Lint · 断链/一致性体检"]
    B4["Writer + Fact-Check Swarm"]
  end

  subgraph Vault["用户独立知识库（纯相对路径，随处搬家）"]
    RAW["raw/（硬只读）"]
    WIKI["wiki/ · assets/"]
    COURSE["course/ · lessons/"]
    DB[".index/kb.sqlite (FTS5)"]
  end

  DSH --> C
  WEB --> C
  C --> B1 & B2 & B3 & B4
  B1 & B2 & B3 & B4 --> RAW & WIKI & COURSE & DB
```

---

## ✨ 核心特性矩阵

| 模块 | 能力亮点 |
| --- | --- |
| **单出口多 Bot 工作台** | 前台仅面对 `Chief`，幕后 6 个专项 Bot 可折叠查看；顶部进度条一键展开实时管线回放 |
| **整图 & 整表防碎裂提取** | `extract_figures_v2.py` 双向探测并完整截取 `Figure N` / `Table N`（含 SPIE/IEEE `-`/`–`/`—` 分隔符），正文矢量角标悬停预览、点击灯箱 |
| **Obsidian 式活体星系** | `d3-force` + 高 DPI Canvas 60 FPS 弹性拖拽、多宇宙/多分类真子图重排 |
| **划选就地问答 & 重消化** | 选区正旁就地展开 `问 @chief / 标疑反馈` 卡片，汇总本篇全部互动一键重消化升级 |
| **图书馆台账 + 补充材料** | 按 `仅入库 / 短消化 / 长消化` 管理全部资料，支持向已有论文追加 SI / Appendix 增量消化 |
| **课程化微课（`0.3.x` 主打）** | `paper-tutor` Skill（不新建常驻 Bot）一键拆解 L1–L4 关卡，含 `SUMMARY.md` 与进度追踪 |

---

## 🔒 安全与可迁移设计

| 维度 | 承诺与机制 |
| --- | --- |
| **知识库随处搬家** | SQLite 索引与双链**全部使用相对路径**；顶栏点击「`库: ...`」即可**原地切换**或**全量复制校验迁移**（保留原目录作备份） |
| **密钥零落盘** | API Key 仅走系统环境变量（如 `ZHIPU_API_KEY` / `DEEPSEEK_API_KEY`）或进程内存；`_meta/bot_routes.json` 仅存非敏感模型分配 |
| **原件防误改** | `raw/` 目录 OS 级硬只读锁定，外部 PDF / 网页默认标记 `untrusted` |

---

## 💬 常用指令（`dsh` 内直接输入）

| 指令 | 作用 |
| --- | --- |
| `/kb library [关键词]` | 查看图书馆台账与消化状态 |
| `/kb query <问题>` | 基于 SQLite FTS5 的原文证据检索 |
| `/kb ingest <文件名>` | 写入隔离库并启动 `fast_ingest` |
| `/kb lint` | 启动断链、孤岛与一致性体检 |
| `/kb deep_read <slug>` | 先出精读审批提案卡（确认后再花 token） |

---

## 🗺 路线图

- **`v0.2.x`（当前）**：稳定 `dsh` 插件挂载、全链路图文消化、图书馆台账、划选重消化与 Vault 目录切换/迁移。
- **`v0.3.x`**：深度打磨 `paper-tutor` 课程化学习模式（`SUMMARY.md` 表格富渲染、错题复盘、live LLM 精讲考例）。

---

## 📄 开源协议

本项目采用 **[Apache License 2.0](LICENSE)** 开源协议（与 `DS-Bot` 保持一致）。
Copyright 2026 LuckyZ10.
