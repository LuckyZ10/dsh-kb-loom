<div align="center">

<img src="docs/assets/hero-banner.jpg" alt="dsh-kb-loom Hero Banner" width="100%" style="border-radius: 14px;" />

# KB Loom

**在 DeepSeek Harness 里点开小书灵，读论文、查图表、看知识图谱，把问题发回当前对话。**

![Version](https://img.shields.io/badge/version-v0.3.3-2563eb?style=flat-square)
![DSH](https://img.shields.io/badge/DSH-0.4.0--rc.1-7c3aed?style=flat-square)
![Local First](https://img.shields.io/badge/storage-Local_First_SQLite-16a34a?style=flat-square)
![License](https://img.shields.io/badge/License-Apache--2.0-orange?style=flat-square)

</div>

## 安装到 DeepSeek Harness

**复制下面整段给 DSH 对话框，按提示批准。** 首次安装无需添加索引。

```text
请在当前 DSH 安装并启用 KB Loom 0.3.3。只用 plugin_manager 管理插件，先用 list_bundles 查找 dsh-kb-loom，limit 取 100，按 nextOffset 翻页。
未安装时调用 plugin_manager，参数如下
{"action":"install_bundle","target":"git+https://github.com/LuckyZ10/dsh-kb-loom.git#35885ac177d52730dd0d076486ba58f6ea3ccddb","enabled":true}
已装同来源同版本但未启用时用 set_bundle 启用。遇到其他版本或来源请保留现状并提示我在「插件 → 发现」更新。
保留审批，不卸载、不手改配置、不执行脚本。核实已启用后用 kb_chief 的 status 检查环境。需重启时请说明。工具不可用时请给出「插件 → 我的 → 添加插件」和上面的 target。
```

**也可以直接安装**　进入「插件 → 我的 → 添加插件」，粘贴下方地址，确认来源为 `LuckyZ10/dsh-kb-loom` 后安装并启用。

```text
git+https://github.com/LuckyZ10/dsh-kb-loom.git#35885ac177d52730dd0d076486ba58f6ea3ccddb
```

**首次打开**　发 `/kb status` 自检。点击小书灵或「插件 → 我的 → KB Loom → 设置」。已有可用环境就能直接使用，缺依赖时点击「准备独立环境」。需要 Python 3.11+ 或 [uv](https://docs.astral.sh/uv/)。安装第三方插件会在宿主上运行代码，请核对来源和权限。

**更新已有版本**　在「插件 → 我的」启用「自定义插件索引」，进入「发现」，添加或刷新 [KB Loom 索引](https://raw.githubusercontent.com/LuckyZ10/dsh-kb-loom/main/index.json?v=0.3.3)，选择「更新」。旧版曾手动注册同名命令时先停用旧入口。

## 第一次使用

1. 在「插件 → 我的 → KB Loom → 设置」选择独立 Vault、首选端口和按需自启。点 **小书灵**、会话顶栏的线描图标或右栏 **＋ → KB Loom** 打开工作台。
2. 在新会话输入 `/kb ingest `，点「＋ → 文件」选择一份本地 PDF，确认出现蓝色文件标签后发送。也可从图书馆上传 PDF、Markdown 或 TXT。用 `/kb library` 查看资料，`/kb query 关键词` 检索，`/kb lint` 查断链。
3. 在工作台划选提问，回答保存在左侧对话中。论文处理默认跟随当前会话的模型。也可在顶部固定处理模型，重启插件后恢复跟随。四层课程在后台生成，稍后可以回来查看进度。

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
