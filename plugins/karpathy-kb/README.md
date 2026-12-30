# KB Loom for DeepSeek Harness

## 安装和自检

1. 在 [公开仓库首页](https://github.com/LuckyZ10/dsh-kb-loom#readme) 复制安装提示词，发送到 DSH Desktop 0.4.0-rc.1，核对来源并按提示审批。若当前会话没有 `plugin_manager`，将首页的安装地址粘贴到「插件 → 我的 → 添加插件」。安装会影响当前配置下的所有会话。
2. 发 `/kb status` 查看版本和后端环境。此检查不会连接知识库。若 DSH 要求重启，先重启再检查。在「插件 → 我的 → KB Loom → 设置」选择独立目录、端口和按需自启。
3. 已具备依赖时直接点小书灵。缺依赖时，在设置或小书灵面板点击「准备独立环境」。它在 `~/.kb-loom/runtime/` 创建独立 Python 环境，从 PyPI 安装包内 `requirements.txt` 列出的依赖，只接受预编译包。系统需可调用 Python 3.11+（含 venv）或 uv。只有 uv 时将由它下载 Python 3.12。无需全局 pip 安装，也可自行放置同版本的 `kb-loom.exe` 到 Windows 组合包根目录。
4. 升级请在「插件 → 发现」添加或刷新 [KB Loom 索引](https://raw.githubusercontent.com/LuckyZ10/dsh-kb-loom/main/index.json)，确认 Git 来源后更新。不要为了更新而先卸载。

## 使用

- 点击可拖动的小书灵或会话顶栏的线描图标开合工作台。也可以从右侧栏的「＋ → KB Loom」进入。插件设置可以隐藏或复位小书灵。它只出现在 DSH 窗口内。
- 新会话可以直接输入 `/kb ingest `，留一个空格，再点「＋ → 文件」选择一份本地 PDF（最多 128 MiB）。确认出现蓝色文件标签后发送，输入框旁显示结果。纯文本路径不会被读取。上传 PDF、Markdown 或 TXT 也可用图书馆。
- `/kb library` 查看资料，`/kb status` 查询进程，`/kb query 词条` 查找来源，`/kb lint` 查断链。也可以让当前模型使用 `kb_chief` 工具。
- 顶部模型选择框默认跟随 DSH 当前会话，可以固定本会话的论文处理模型，重启插件后恢复跟随。已提交请求使用原模型。课程可以后台生成。划选问题含来源、选段与少量前后文，交给左侧会话模型回答。
- 受管后端仅监听本机。端口冲突时由系统另选端口。关闭标签保留服务，停用插件则结束它拥有的进程。重新启用后，从顶栏打开标签。
- 已安装旧版脚本的 Web 用户请先停用旧的手工加载行，再安装组合包，防止命令重复。不要把组合包解压在 Vault 内。

## 接口依据

以 0.4.0-rc.1 桌面包的 `resources/app.asar/dsh/node_modules/@deepseek-ai/` 为基准。

| 功能 | 原包与接口 |
| --- | --- |
| 组合包及图标 | `dsh-package-manifest/src/types.ts` 的 DshBundleManifest、DshClientManifest 和根级 icon。参考 `dsh-experimental-badge-skill-bundle` 和 `dsh-office-frame-forwarding-bundle` 的清单及 locale 元数据 |
| 自定义索引 | `dsh-plugin-market-index/src/index.ts` 的 parseMarketIndex。每次发布锁定 40 位 Git SHA，根目录省略 path，语言键用 zh、en |
| 对话安装 | `dsh-plugin-manager/src/tools.ts` 定义 plugin_manager 的 list_bundles、install_bundle 和 set_bundle。target 由 `dsh-plugin-market-index/src/index.ts` 的 marketInstallTarget 规则生成。需要宿主批准时遵循提示，工具不支持原地更新 |
| 会话入口 | `dsh-client-ui-conversation/src/client/contract/slots.ts` 的 conversation.session.header.utilities 与 `dsh-client-ui-sidebar-right/src/client/service.ts` 的 openTab、hide |
| 常驻入口 | `dsh-client-ui-layout/src/client/index.ts` 的 shell.overlay 是 root 列表。右栏「开始」卡片使用 `dsh-client-ui-sidebar-right/src/client/tab-registry.ts` 的 guide 与 SidebarRightGuideEntry |
| 附件 | `dsh-commands/src/types.ts` 的 CommandInputDescriptor.attachments 需要显式声明。FileBlock 交给 `dsh-attachment/src/index.ts` 的 readFileStream 验证 |
| Desktop 本地文件 | `dsh-client-ui-conversation/src/client/apply.ts` 中的 addFiles 将本地非图片转成 reference。通过 conversation.input.overlay 订阅 SessionInput.state，仅在 submitting 阶段匹配本会话的单个 PDF 标签。宿主经 owner 路由确认后才能读取，禁止按普通文本或工具参数访问文件 |
| 欢迎页反馈 | `dsh-client-ui-commands/src/client/service.ts` 发布 command/executed，所属会话的 SessionInput.notify 显示命令结果 |
| 会话模型选择 | `dsh-client-ui-model-selection/src/client/service.ts` 的 modelDirectories.directoryFor(id).store 提供会话当前模型及列表。服务端用 `dsh-llm/src/index.ts` 的 isModelInCatalog 校验固定模型 |
| 面板与配置 | `dsh-client-ui-sidebar-right/src/client/contract/slots.ts` 的 sidebar.right.pane.tab，`dsh-client-ui-plugin-manager/src/client/slot-contract.ts` 的 plugins.bundle.config |
| 当前会话 | `dsh-client-ui-conversation/src/client/service.ts` 的 IConversation.send，使用 ctx.sessions.scope(id) 获取拥有者，避免跨会话投递 |
| 模型与鉴权 | `dsh-client-connection/src/rpc-host.ts` 的 owner 专用精确路由。通过 `dsh-api-session-controller/src/agent.ts` 的 resolveAgent，读取 agent.model.current()，再调用 `dsh-llm/src/index.ts` 的 stream。进程管道只传请求与生成结果，模型凭据留在 DSH |

官方参考 [插件索引](https://deepseek-harness.github.io/deepseek-harness/guide/plugin-market) · [Desktop](https://github.com/deepseek-ai/deepseek-harness/blob/master/apps/desktop/README.zh.md)。
