# KB Loom for DeepSeek Harness

在 DSH Desktop 0.4.0-rc.1 打开「插件 → 发现」，添加 [KB Loom 索引](https://raw.githubusercontent.com/LuckyZ10/dsh-kb-loom/main/index.json)。确认 Git 来源后安装并启用。通过「我的 → KB Loom → 设置」修改知识库路径、首选端口和按需自启。Python 需要能从桌面程序的 PATH 启动，依赖见根目录 requirements.txt。

## 使用

- 在会话工具栏点 KB Loom 打开或收起右侧面板。在图书馆上传 PDF、打开来源或生成四层课程。提问时选段和问题发送至此标签所属的会话。
- `/kb library` 查看资料，`/kb status` 查询进程，`/kb query 词条` 查找来源，`/kb lint` 查断链。也可以让当前模型使用 `kb_chief` 工具。PDF 请从图书馆上传，命令入库针对文本。
- 受管后端仅监听本机。端口冲突时由系统另选端口。关闭标签保留服务，停用插件则结束它拥有的进程。重新启用后，从顶栏打开标签。
- 已安装旧版脚本的 Web 用户请先停用旧的手工加载行，再安装组合包，防止命令重复。不要把组合包解压在 Vault 内。

## 接口依据

以 0.4.0-rc.1 桌面包的 `resources/app.asar/dsh/node_modules/@deepseek-ai/` 为基准。

| 功能 | 原包与接口 |
| --- | --- |
| 组合包及图标 | `dsh-package-manifest/src/types.ts` 的 DshBundleManifest、DshClientManifest 和根级 icon。参考 `dsh-experimental-badge-skill-bundle` 和 `dsh-office-frame-forwarding-bundle` 的清单及 locale 元数据 |
| 自定义索引 | `dsh-plugin-market-index/src/index.ts` 的 parseMarketIndex。每次发布锁定 40 位 Git SHA，根目录省略 path，语言键用 zh、en |
| 会话入口 | `dsh-client-ui-conversation/src/client/contract/slots.ts` 的 conversation.session.header.utilities 与 `dsh-client-ui-sidebar-right/src/client/service.ts` 的 openTab、hide |
| 面板与配置 | `dsh-client-ui-sidebar-right/src/client/contract/slots.ts` 的 sidebar.right.pane.tab，`dsh-client-ui-plugin-manager/src/client/slot-contract.ts` 的 plugins.bundle.config |
| 当前会话 | `dsh-client-ui-conversation/src/client/service.ts` 的 IConversation.send，使用 ctx.sessions.scope(id) 获取拥有者，避免跨会话投递 |
| 模型与鉴权 | `dsh-client-connection/src/rpc-host.ts` 的 owner 专用精确路由。通过 `dsh-api-session-controller/src/agent.ts` 的 resolveAgent，读取 agent.model.current()，再调用 `dsh-llm/src/index.ts` 的 stream。进程管道只传请求与生成结果，模型凭据留在 DSH |

官方参考 [插件索引](https://deepseek-harness.github.io/deepseek-harness/guide/plugin-market) · [Desktop](https://github.com/deepseek-ai/deepseek-harness/blob/master/apps/desktop/README.zh.md)。
