# 开源复用调研与选型

调研日期：2026-11-30。通过 GitHub 仓库元数据及 README 检查维护状态、许可证和架构适配度，再用本仓库的构建、数据往返与双浏览器测试验证选型。原始元数据摘录见 [research-evidence.json](./research-evidence.json)。

## 已采用

| 仓库 | 许可证 | 使用位置 | 选择原因 |
| --- | --- | --- | --- |
| [Dexie.js](https://github.com/dexie/Dexie.js) | Apache-2.0 | `src/services/projectStore.ts` | IndexedDB 事务、项目与表分开保存、离线队列持久化。保留旧存档用于恢复。没有使用 README 已标记废弃的 dexie-observable / dexie-syncable。 |
| [Papa Parse](https://github.com/mholt/PapaParse) | MIT | `src/csvParser.ts`、Worker | 复用成熟的 CSV 分块解析，解决双引号跨块与引号内换行问题；额外拒绝字段数不一致和重复表头。 |
| [fflate](https://github.com/101arrowz/fflate) | MIT | `src/zip.ts` | 同时支持存储与 Deflate ZIP、UTF-8 文件名；入口另外验证 CRC、路径、重复文件与解压大小。 |
| [Fastify](https://github.com/fastify/fastify) | MIT | `server/app.ts` | 小型 HTTP 服务，配合静态资源、CORS、限流插件运行一个可部署实例。 |
| [better-sqlite3](https://github.com/WiseLibs/better-sqlite3) | MIT | `server/store.ts` | 单进程 SQLite 事务保存数据、操作日志、幂等回执和权限凭证摘要。适合首版小团队共享。 |
| [Zod](https://github.com/colinhacks/zod) | MIT | 项目、操作、文件输入边界 | 共享服务与前端使用同一数据约定；校验外部文件与同步操作。 |

采用 npm 包，不复制完整平台代码。新增版本固定在 package.json 与 package-lock.json。React、Tauri 与现有表格编辑器继续使用。

## 评估后未引入

| 仓库 | 调研结论 | 本轮决策 |
| --- | --- | --- |
| [Label Studio](https://github.com/HumanSignal/label-studio) | Apache-2.0，持续维护，具备项目、标签配置和模型预测流程。完整平台的后端、界面和任务模型与当前工具差异大。 | 参考“项目统一规范、预测与正式标注分离”的流程，保留本仓库四种标注范围与表格编辑能力。 |
| [Argilla](https://github.com/argilla-io/argilla) | Apache-2.0。README 明确表示原作者已转向新项目，后续以修复和补丁为主，不再新增功能。 | 参考人机复核方式，不作为新的核心平台依赖。 |
| [TanStack Table](https://github.com/TanStack/table) | MIT，持续维护，适合排序、筛选等表状态。 | 现有编辑器已有虚拟行、范围选择、快捷键和布局控制。整体替换会增加回归面，本轮只修复选区语义。 |
| [Yjs](https://github.com/yjs/yjs) | README / LICENSE 标明 MIT；GitHub 许可证自动识别为 NOASSERTION。适合实时共享文档。 | 当前目标是异步协同标注，明确冲突比自动合并文本更重要。采用操作队列与版本检查，不引入 CRDT、WebSocket 和在线光标。 |
| [Better Auth](https://github.com/better-auth/better-auth) | MIT，持续维护，可用于后续账号体系。 | 首版采用创建者私有连接与可撤销邀请，不引入账号注册、邮件和外部身份服务。需要组织账号时再单独接入。 |
| [PocketBase](https://github.com/pocketbase/pocketbase) | MIT。调研时 GitHub API 返回 `archived: true`。 | 不作为本轮新的共享服务基础。此结论是调研日期的状态，不推断其未来维护情况。 |

## 实现约束与验证

- 默认本地项目；创建者明确点击发布时才向选定服务发送项目快照。
- 每个项目一套标签规范，多张表使用稳定表 / 行 / 列 / 标签 ID。
- 数字版本与唯一修订标识一起校验，避免离线分支恰好具有相同版本号时误覆盖。
- 操作幂等、HTTP 增量轮询；冲突保留本地意图，供用户明确选择。
- 2026-12-01 起移除内置模型功能；原模型建议调研仅作历史参考，外部处理通过普通数据与标签文件完成。
- 验证通过本仓库的单元/服务测试及 Playwright 双上下文流程；不是完整开源项目之间的性能基准。

实现情况及未覆盖的运行环境见 [IMPLEMENTATION.md](./IMPLEMENTATION.md)，部署方式见 [COLLABORATION.md](./COLLABORATION.md)。
