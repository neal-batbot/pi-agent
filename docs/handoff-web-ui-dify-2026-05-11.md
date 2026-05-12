# Web-UI + Dify 接入交接文档

初版日期：2026-05-11  
最近修订：2026-05-13  

范围：`packages/web-ui`（含 `packages/web-ui/example`）+ `packages/agent` + `packages/ai`（生成文件）

## 1. 背景与目标

- 目标：把 `packages/web-ui` 的 `example` 跑通，并接入 Dify（上游 `baseUrl: http://156.224.28.114/v1`）实现可对话体验。
- 聊天流量经 **本地 BFF**（`packages/web-ui/example/server/index.ts`），API Key 在服务端环境变量，前端走 `/api` 代理。
- 现状：workflow/agent 路径下可在 UI 中看到 **可折叠的进度区**（thinking 协议）；thinking 区块在正文流式阶段不再误显示「整轮都在 Thinking」的闪烁。

## 2. 当前接入方式（重要）

- Example 前端：`createDifyStreamFn()` 请求 **BFF** `POST /api/chat`（Vite 代理到 Node `PORT`，默认 3001），不再把 Dify Key 放在浏览器里。
- Provider key：`main.ts` 里 `onApiKeyRequired` 对 `DIFY_PROVIDER` 直接放行（仅占位，真实鉴权在 BFF）。
- Dify 会话标识：
  - `user`：前端生成并持久化（localStorage）
  - `conversation_id`：按 sessionId 维度持久化（localStorage）

## 3. 修改点概览（按影响面）

### 3.0 最新变更（2026-05-13）

- `packages/web-ui/example/src/dify.ts`
  - 将 thinking 进度从「节点运行与技术表格交错追加」改为 **buffer-then-flush**：
    - `node_running`：仅追加叙事 bullet（用户可读进度）
    - `node_finished`：仅缓存审计表格行（`auditRows[]`）
    - workflow 结束 / `message_end` / stream 末尾：一次性 `flushAuditTable()` 输出完整技术表格
  - 默认进度标题改为英文 `## Progress`，减少中英混杂。
  - 保留 workflow completion footer 与 wall-clock footer（用于收口和时长感知）。
- `packages/web-ui/example/src/dify-process-copy.ts`
  - 叙事文案从粗粒度 phase label 改回 **per-node 语义映射**，并统一为英文文案：
    - `用户输入/start` → `Parsed your goal and split retrieval paths`
    - `search memory/http-request` → `Searching prior clues and relevant context`
    - `get memory/code` → `Extracted high-signal snippets and denoising`
    - `intention/llm` → `Choosing the best retrieval strategy and angle`
    - `router/if-else` → `Selected execution branch and deep processing`
    - `Agent/agent` → `Agent running: multi-step retrieval and synthesis`
  - fallback：`Running "{step}"`。
- `packages/web-ui/example/server/index.ts`
  - 增加 `agent_thought -> thought_delta` 的受控前传能力（可配置开关、条数与长度上限），用于前端 thinking 区持续显示有信息量的推理片段。
- `packages/web-ui/src/components/ThinkingBlock.ts` + `packages/web-ui/src/utils/i18n.ts`
  - 折叠头支持流式状态与耗时显示（如 `In progress · Elapsed · 12s`）。
  - 折叠摘要逻辑过滤表格与技术噪声，优先展示最后一条可读进度语句。

### 3.1 Agent streaming 状态

- 文件：`packages/agent/src/agent.ts`
- 变更：在 `processEvents` 的 `agent_end` 分支将 `_state.isStreaming = false`，与会话收尾一致，避免输入栏长时间锁定在「输出中」。

### 3.2 Web UI：thinking 阶段与展示（方案 A + B）

- `packages/web-ui/src/components/AgentInterface.ts`  
  - 订阅 `message_update`，根据 `assistantMessageEvent.type` 维护 `_thinkingPhaseStreaming`（`thinking_start` / `thinking_delta` 为 true，`thinking_end` 为 false）；`message_start` / `message_end` / `agent_end` 复位。  
  - 将 `_thinkingPhaseStreaming` 传给 `<streaming-message-container>`。
- `packages/web-ui/src/components/StreamingMessageContainer.ts`：新增 `thinkingPhaseStreaming`，传给 `assistant-message`。
- `packages/web-ui/src/components/Messages.ts`（`assistant-message`）：可选 `thinkingPhaseStreaming`；仅 **thinking 区块**使用 `thinkingPhaseStreaming ?? isStreaming`，tool 等仍跟会话级 `isStreaming`。
- `packages/web-ui/src/components/ThinkingBlock.ts`：折叠标题使用 i18n `Thinking collapsed title`（EN「Progress」/ DE「Fortschritt」）；折叠态展示 **最后一行非空内容**摘要（与 Dify 进度行 `[Running]…` / `[Done …]` 对齐）。
- `packages/web-ui/src/utils/i18n.ts`：增加 `Thinking collapsed title` 文案键。

历史：`AgentInterface` 曾对 `<message-list>` 使用 `messages.slice()` 以避免原地 mutate 不触发重渲染（仍适用）。

### 3.3 Example：BFF（Dify 代理）

- 文件：`packages/web-ui/example/server/index.ts`
- 要点：
  - 不再丢弃 `workflow_started` / `workflow_finished` / `node_started` / `node_finished`；仍丢弃 `agent_log`、`agent_thought`、`tts_*` 等噪声。
  - 将上述四类事件规范为 SSE：`event: "node_progress"`（含 `title`、`status`、`node_id`、`node_type`、`index`、`elapsed` 等）。
  - 保留 thinking 标签剥离、`message_end` 兜底拉 `/messages`、超时与 hint 等既有逻辑。

### 3.4 Dify 适配层（浏览器）

- 文件：`packages/web-ui/example/src/dify.ts`
- 要点：
  - 解析 BFF SSE；遇 `node_progress` 时映射为 `thinking_start` / `thinking_delta`，workflow 级结束或 `message_end` 时 `thinking_end`。
  - 正文块与 thinking 块 **分 content index**（thinking 在前、text 在后）。
  - 仍以 `message_end` 收口；无正文分片时 `/messages` 兜底逻辑保留。

### 3.5 AI 生成文件

- 文件：
  - `packages/ai/src/models.generated.ts`
  - `packages/ai/src/image-models.generated.ts`
- 说明：生成物大 diff；非手工编辑。若需与主线对齐，应以 `packages/ai/scripts/generate-models.ts` 为准重新生成后再提交。

## 4. 本地启动与验证

- 依赖安装（monorepo 根目录）：`npm install`
- 启动 example（BFF + Vite）：`cd packages/web-ui && npm run dev`（example 子项目的 `dev` 脚本；勿在仓库根目录假定存在 `npm run dev`）。
- BFF：配置 `.env` 或环境中 `DIFY_API_KEY`；可选 `DIFY_BASE_URL`、`PORT`。
- 访问：`http://localhost:5174/`（以本地端口为准）

自动化：

- 根目录：`npm run check`
- Example：`cd packages/web-ui/example && npm run e2e:bff`

建议手工验证清单：

- 能发送消息并收到回复
- Workflow 场景：折叠区显示节点进度；workflow 结束后正文开始打字时 **进度标题不再 shimmer**
- 回复结束后输入框可继续发下一条
- 刷新后 `?session=...` 恢复历史；New Session / Sessions 列表行为正常

## 5. 已知问题与专业判断

### 5.1 技术问答「像卡住」

- BFF 过滤噪声 + `node_progress` 映射后，**可见进度与 thinking 语义**已改善；若仍在某一节点停留很久，多半是 Dify/workflow 执行耗时，需编排或上游优化。
- `<think>` 类内容仍由 BFF 剥离，避免污染正文。

### 5.2 安全风险

- Key 已下沉到 BFF；生产环境仍需补：认证、`user` 约束、限流与审计。

## 6. 提交与拆分建议（可选）

若要拆分 commit，可参考：

1. `agent.ts` + web-ui thinking UX（不含 example）
2. example BFF + `dify.ts`
3. `packages/ai` 生成文件单独一条

当前仓库也可能已将上述合并为一条功能提交，按团队习惯即可。

## 7. 回滚策略

- 回滚最近一条：`git revert HEAD`
- 仅本地撤销提交保留改动：`git reset --soft HEAD~N`
- 避免在未确认下使用 `git reset --hard` / `git checkout .`

## 8. 下一步建议（可选）

- BFF：鉴权、速率限制、结构化日志
- 若要多语言标题文案：扩展 `i18n` 或按 locale 切换 example
