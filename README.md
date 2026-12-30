<div align="center">

<img src="docs/assets/hero-banner.jpg" alt="dsh-kb-loom Hero Banner" width="100%" style="border-radius: 14px;" />

# dsh-kb-loom

**Weave papers, whole figures/tables, and live Q&A into a self-evolving knowledge constellation on DeepSeek Harness (`dsh`).**

将零散论文、完整图表/表格、划选问答与课程微课，**编织成一张活体知识星系**（零 Fork 挂载至 `dsh`）。

![Version](https://img.shields.io/badge/version-v0.3.2-2563eb?style=flat-square)
![Plugin](https://img.shields.io/badge/dsh-Zero--Fork_Plugin-7c3aed?style=flat-square)
![Local First](https://img.shields.io/badge/storage-Local_First_SQLite-16a34a?style=flat-square)
![Security](https://img.shields.io/badge/secrets-Env_Only_Zero_Disk-0f766e?style=flat-square)
![Python](https://img.shields.io/badge/Python-3.11+-3776ab?style=flat-square)
![License](https://img.shields.io/badge/License-Apache--2.0-orange?style=flat-square)

*Inspired by Andrej Karpathy's LLM Wiki & structured harness-learning workflows.*

</div>

---

## 在 DeepSeek Harness Desktop 中使用

支持 DSH 0.4.0-rc.1。电脑需已安装 Python 3.11+ 和本包的依赖。首次使用在下载的源码目录运行 `python -m pip install -r requirements.txt`。使用已安装这些依赖的同一个 Python，或者将同版本 `kb-loom.exe` 置于组合包根目录。

1. 在 **插件 → 我的** 启用「自定义插件索引」，进入 **发现**，添加或刷新 [KB Loom 索引](https://raw.githubusercontent.com/LuckyZ10/dsh-kb-loom/main/index.json?v=0.3.2)。
2. 确认包名 `dsh-kb-loom`、版本 `0.3.2` 和 GitHub 来源，安装并启用。在 **插件 → 我的 → KB Loom → 设置** 选择独立 Vault、首选端口和按需自启。插件不改写用户的 Cordis 配置。旧版曾手工插入同名命令时，请先在对应 profile 中停用旧入口。
3. 打开会话，点 **小书灵** 展开或收起工作台。它可以拖动，在插件设置里可以复位或隐藏。也可以点会话顶栏的线描图标，或从右栏 **＋ → KB Loom** 打开。划选提问把问题、来源和引文附近的文字交给当前 DSH 会话，回答保存在左侧对话中。
4. 在新会话输入 `/kb ingest `，保留空格，点「＋ → 文件」选择一份本地 PDF，确认出现蓝色文件标签后发送。输入框旁会显示结果，纯文本路径不会被读取。也可从图书馆上传 PDF、Markdown 或 TXT。用 `/kb library` 查看资料，`/kb status` 查看状态，`/kb query 关键词` 检索，`/kb lint` 体检。也可以请 DSH 调用 `kb_chief` 的 `library` 操作。精读在工作台主动确认。
5. 论文处理默认跟随当前会话的模型。可以在工作台顶部固定本会话的处理模型，重启插件后恢复跟随。已发出的请求继续使用原模型。四层课程在后台生成，可返回图书馆，稍后再看进度。

工作台只绑定本机，首次使用时按需启动。默认目录为 `~/KB-Loom-DSH`，首选端口为 18765。端口占用时自动切换，请用顶栏按钮进入。插件设置保存在 `~/.kb-loom/dsh.json`。DSH 托管的论文消化、精读和课程生成使用会话模型，可能消耗模型额度。发给模型的材料包括论文正文、图注和引文。插件不需要另存模型凭据。停用插件会停止它启动的后端。

## 独立运行

从发行版下载独立程序，或在源码目录运行以下命令。独立应用保留 Chief 与模型设置。安装脚本只准备本地依赖和独立配置，Desktop 安装由插件管理器负责。

```powershell
.\install.ps1
.\start.ps1
```

## 📸 实拍界面预览

| 划选就地浮窗问答 & 矢量 `Figure / Table` 角标 | `paper-tutor` 四层 React Flow 可通关微课 |
| :---: | :---: |
| <img src="docs/assets/inline-qa.png" alt="划选就地问答与图表角标" width="100%" /> | <img src="docs/assets/course-mode.png" alt="四层论文课程树" width="100%" /> |
| 选中任意段落正旁展开问答/标疑卡片，悬停 `Table N`/`Figure N` 浮出原图 | 一键把单篇论文拆为 L1–L4 关卡，附一页速查 `SUMMARY.md` 与通关追踪 |

插件开发接口与版本约束请参阅 [插件说明](plugins/karpathy-kb/README.md)。许可为 Apache-2.0。
