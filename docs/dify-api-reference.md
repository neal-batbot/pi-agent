# Dify 工作流编排对话型应用 API（参考）

本文档整理自 Dify Service API 说明，供本地集成与 BFF 代理实现参考。

**Base URL（示例环境）:** `http://156.224.28.114/v1`

**鉴权:** 所有请求在 Header 中携带：

```http
Authorization: Bearer {API_KEY}
```

**安全:** API Key 必须存放在服务端（如 BFF 环境变量 `DIFY_API_KEY`），勿写入前端仓库或提交到 Git。

---

## POST /chat-messages

发送对话消息（创建会话消息）。

### Request Body

| Name | Type | Description |
|------|------|-------------|
| query | string | 用户输入/提问内容 |
| inputs | object | App 变量，默认 `{}` |
| response_mode | string | `streaming`（SSE，推荐）或 `blocking` |
| user | string | 终端用户标识，应用内唯一 |
| conversation_id | string | 选填；继续会话时传入 |
| files | array | 文件列表（Vision 等） |
| auto_generate_name | bool | 选填，默认 true |
| workflow_id | string | 选填，指定工作流版本 |
| trace_id | string | 选填，链路追踪 |

### Blocking 响应

`Content-Type: application/json`，`ChatCompletionResponse`：`event`, `task_id`, `id`, `message_id`, `conversation_id`, `mode`, `answer`, `metadata`, `created_at` 等。

### Streaming 响应

`Content-Type: text/event-stream`，每个块 `data: {...}\n\n`。

主要 `event` 类型：

- **message**: LLM 文本分片；字段含 `task_id`, `message_id`, `conversation_id`, `answer`, `created_at`
- **message_file**: 文件事件（如 image）；`url`, `belongs_to` 等
- **message_end**: 流结束；含 `metadata.usage` 等
- **message_replace**: 内容审查替换后的全文 `answer`
- **workflow_started / node_started / node_finished / workflow_finished**: 工作流追踪（BFF 侧通常过滤）
- **tts_message / tts_message_end**: TTS（可选过滤）
- **error**: 异常，`status`, `code`, `message`
- **ping**: 约每 10s 保活（BFF 侧通常过滤）

### 常见错误码

404 对话不存在；400 `invalid_param`, `app_unavailable`, `provider_not_initialize`, `provider_quota_exceeded`, `workflow_not_found` 等；500 内部错误。

### curl 示例

```bash
curl -X POST 'http://156.224.28.114/v1/chat-messages' \
  --header 'Authorization: Bearer {API_KEY}' \
  --header 'Content-Type: application/json' \
  --data-raw '{
    "inputs": {},
    "query": "What are the specs of the iPhone 13 Pro Max?",
    "response_mode": "streaming",
    "conversation_id": "",
    "user": "abc-123"
  }'
```

---

## POST /files/upload

`multipart/form-data`：`file`, `user`（需与发消息时 `user` 一致）。

响应：`id`, `name`, `size`, `extension`, `mime_type`, `created_by`, `created_at`。

---

## GET /files/:file_id/preview

预览或下载已上传文件。Query: `as_attachment`（可选）。

---

## GET /end-users/:end_user_id

查询终端用户信息。

---

## POST /chat-messages/:task_id/stop

停止流式响应。Body: `{ "user": "..." }`。响应 `{ "result": "success" }`。

---

## POST /messages/:message_id/feedbacks

消息点赞/点踩。Body: `rating` (`like` | `dislike` | null), `user`, `content`。

---

## GET /app/feedbacks

Query: `page`, `limit`。

---

## GET /messages/{message_id}/suggested

Query: `user`。下一轮建议问题。

---

## GET /messages

会话历史（倒序分页）。

Query: `conversation_id`, `user`, `first_id`, `limit`。

响应：`data[]` 含 `id`, `conversation_id`, `query`, `answer`, `message_files`, `retriever_resources`, `has_more`, `limit`。

---

## GET /conversations

会话列表。Query: `user`, `last_id`, `limit`, `sort_by`。

---

## DELETE /conversations/:conversation_id

Body: `{ "user": "..." }`。成功 `204 No Content`。

---

## POST /conversations/:conversation_id/name

Body: `name`, `auto_generate`, `user`。

---

## GET /conversations/:conversation_id/variables

Query: `user`, `last_id`, `limit`, `variable_name`（可选）。

---

## PUT /conversations/:conversation_id/variables/:variable_id

Body: `value`, `user`。

---

## POST /audio-to-text

`multipart/form-data`: `file`, `user`。

---

## POST /text-to-audio

JSON: `message_id`, `text`, `user`。

---

## GET /info

应用基本信息：`name`, `description`, `tags`, `mode` 等。

---

## GET /parameters

开场白、表单、`file_upload`、`system_parameters` 等。

---

## GET /meta

工具图标等 Meta。

---

## GET /site

WebApp 设置。

---

## GET|POST|PUT|DELETE /apps/annotations*

标注 CRUD 与标注回复任务（详见控制台文档）。

---

## 与本仓库 BFF 的关系

`packages/web-ui/example/server` 中的 BFF：

- 向此 Base URL 转发 `/v1/chat-messages`（及相关兜底 `/v1/messages`、停止接口）
- 过滤 workflow/node/ping/TTS 等事件，并对 `answer` 中的 `<think>...</think>` 做清洗
- API Key 仅从服务端环境变量读取

详见交接文档 `docs/handoff-web-ui-dify-2026-05-11.md`。
