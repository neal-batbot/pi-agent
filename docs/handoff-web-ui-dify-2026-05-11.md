# Web-UI + Dify 接入交接文档

日期：2026-05-11  
范围：`packages/web-ui`（含 `packages/web-ui/example`）+ `packages/agent` + `packages/ai`（生成文件）

## 1. 背景与目标

- 目标：把 `packages/web-ui` 的 `example` 跑通，并接入 Dify（`baseUrl: http://156.224.28.114/v1`）实现可对话体验。
- 现状：页面可用，支持会话保存/刷新恢复/新建会话；但技术问答分支在 Dify 侧会输出大量 workflow/agent 日志与 `<think>`，导致体验有时“看起来像卡住”。

## 2. 当前接入方式（重要）

- 前端 example 直接调用 Dify 的 `/v1/chat-messages`（SSE streaming）。
- API Key 目前在前端示例里是明文（适合本地体验，不适合生产）。
- Dify 会话标识：
  - `user`：前端生成并持久化（localStorage）
  - `conversation_id`：按 sessionId 维度持久化（localStorage）

## 3. 修改点概览（按影响面）

### 3.1 Agent streaming 状态修复

- 文件：`packages/agent/src/agent.ts`
- 变更：在 `agent_end` 事件处理时提前把 `isStreaming=false`，避免 UI 因收口时序导致输入框一直处于“输出中”。

### 3.2 Web UI 消息渲染修复

- 文件：`packages/web-ui/src/components/AgentInterface.ts`
- 变更：给 `<message-list>` 传参改为 `messages.slice()`，避免消息数组原地 mutate 时子组件不触发 rerender。

### 3.3 Example 切到 Dify

- 文件：`packages/web-ui/example/src/main.ts`
- 变更：
  - example 默认模型切到 `DIFY_MODEL`
  - 使用 `createDifyStreamFn()` 作为 `Agent.streamFn`
  - 预置 provider key（`DIFY_PROVIDER`）到本地存储
  - 禁用 attachments/model selector/thinking selector（Dify chatflow 场景不匹配）
  - session 逻辑：首次进入会生成 `sessionId` 并写入 URL `?session=...`；在 `message_end/agent_end` 后自动保存 session

### 3.4 Dify 适配层

- 文件：`packages/web-ui/example/src/dify.ts`
- 变更：
  - 实现 Dify SSE 解析与事件转换为 `AssistantMessageEventStream`
  - 以 `message_end` 为收口信号（不依赖连接自然断开）
  - 增加兜底：如果 `message_end` 之前没有拿到文本分片，会尝试 `GET /messages` 拉取最终 answer

### 3.5 AI 生成文件

- 文件：
  - `packages/ai/src/models.generated.ts`
  - `packages/ai/src/image-models.generated.ts`
- 说明：这两份是大 diff 的生成文件变动，建议后续单独 review；必要时可拆分 commit 或单独回滚。

## 4. 本地启动与验证

- 依赖安装（在 monorepo 根目录）：
  - `cd /Users/zhangjiyu/Downloads/agent/mcu/pi`
  - `npm install`
- 启动 web-ui + example：
  - `cd /Users/zhangjiyu/Downloads/agent/mcu/pi/packages/web-ui`
  - `npm run dev`
- 访问：
  - `http://localhost:5174/`

建议手工验证清单：

- 能发送消息并收到回复
- 回复结束后输入框可继续发下一条
- 刷新后 `?session=...` 会恢复历史
- `New Session` 会清空会话，但不破坏旧会话数据
- `Sessions` 列表可以切回旧会话

## 5. 已知问题与专业判断

### 5.1 “技术问答像卡住”

现象：

- 提交如 `ns800rt烧录指南` 这类技术问题时，前端看起来长时间无有效输出。

根因（Dify 侧行为）：

- Dify streaming 会先输出大量 `workflow_* / node_*` 事件；
- 技术问答进入 `agent` 分支后，会输出 `agent_log` 和 `<think>...</think>` 等中间过程，且工具输出可能非常大；
- 最终可见答案出现较晚，因此体验像卡住。

结论：

- 不改 Dify 编排的情况下，单靠前端很难完全治本；
- 生产级方案应增加服务端代理/BFF 做“事件清洗 + 超时兜底 + key 下沉”。

### 5.2 安全风险

- API Key 当前存在于前端示例中，任何人可在浏览器里提取使用。
- 正式环境必须把 key 放到后端代理，并对 `user`、限流、审计做约束。

## 6. 提交流程（建议拆分）

当前工作区改动包含：

- bugfix（`packages/agent`、`packages/web-ui`）
- example dify 接入（`packages/web-ui/example`）
- 生成文件（`packages/ai/src/*generated.ts`）

建议两条提交：

1. bugfix：`agent.ts` + `AgentInterface.ts`
2. example dify 接入 + 生成文件：`example/src/main.ts` + `example/src/dify.ts` + 生成文件

（如需更清晰：生成文件可单独第三条提交）

## 7. 回滚策略

- 若提交已产生：
  - 回滚最近一条：`git revert HEAD`
  - 回滚最近两条：`git revert HEAD~1..HEAD`
- 若仅本地撤销提交但保留改动：
  - `git reset --soft HEAD~N`
- 若要彻底丢弃未提交改动（高风险操作，谨慎）：
  - 不建议在未确认情况下使用 `git reset --hard`

## 8. 下一步建议（可选）

- 加一个本地 BFF（Node http server 即可）：
  - 过滤 `agent_log` / `workflow_*` / `node_*` 等事件
  - 清洗 `<think>` 内容，仅输出最终 answer
  - `/messages` 兜底
  - API key 下沉到服务端
- 给技术问答做超时策略与错误提示（避免“静默像没反应”）

