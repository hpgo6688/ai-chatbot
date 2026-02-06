# AI Chatbot 项目架构分析

## 一、项目概览

基于 **Next.js 16 (App Router)** 和 **Vercel AI SDK** 的聊天机器人模板，支持多模型、多模态（文本/图片）、Artifact（文档/代码/表格/图片）和流式对话。

| 维度 | 技术选型 |
|------|----------|
| 框架 | Next.js 16 (App Router, React 19) |
| AI | Vercel AI SDK (`ai`), AI Gateway / OpenAI |
| 数据库 | PostgreSQL + Drizzle ORM |
| 认证 | NextAuth.js (Credentials) |
| UI | Tailwind CSS 4, Radix UI, shadcn/ui |
| 代码质量 | Biome / Ultracite (lint + format) |
| 测试 | Playwright E2E |

---

## 二、目录与路由结构

```
ai-chatbot/
├── app/                    # Next.js App Router
│   ├── (auth)/             # 认证相关（路由组，不体现在 URL）
│   │   ├── auth.ts         # NextAuth 配置
│   │   ├── login/          # /login
│   │   └── register/       # /register
│   ├── (chat)/             # 主聊天功能
│   │   ├── layout.tsx      # 侧边栏 + DataStreamProvider
│   │   ├── page.tsx        # / 新对话
│   │   ├── chat/[id]/      # /chat/[id] 已有对话
│   │   └── api/            # 聊天相关 API
│   ├── layout.tsx          # 根布局（字体、主题、SessionProvider）
│   └── globals.css
├── components/             # React 组件
│   ├── ui/                 # shadcn 基础组件
│   ├── ai-elements/        # 流式 UI 元素（消息、推理、工具等）
│   ├── elements/           # 另一套消息/流式元素
│   └── ...                 # 业务组件（Chat、Sidebar、Artifact 等）
├── lib/                    # 核心逻辑（无 UI）
│   ├── ai/                 # 模型、Provider、Prompt、Tools
│   ├── db/                 # Drizzle schema、queries、migrations
│   ├── artifacts/          # Artifact 服务端编排
│   ├── editor/             # 编辑器（Diff、ProseMirror 等）
│   └── types.ts, utils.ts, errors.ts
├── artifacts/              # Artifact 客户端 + 服务端（按类型）
│   ├── code/, text/, sheet/, image/
│   └── actions.ts
├── hooks/                  # 业务 Hooks（消息、滚动、Artifact 等）
└── tests/                  # E2E（Playwright）
```

要点：

- **路由组** `(auth)` / `(chat)` 只做分组，不改变 URL。
- **页面**：`/` 新对话，`/chat/[id]` 已有对话，`/login`、`/register` 认证。
- **API** 集中在 `app/(chat)/api/`，与聊天、文档、文件、历史、投票等强相关。

---

## 三、核心分层

### 1. 展示层（App + Components）

- **根布局** `app/layout.tsx`：Geist 字体、next-themes、SessionProvider、Toaster。
- **聊天布局** `(chat)/layout.tsx`：侧边栏（含用户）、DataStreamProvider、Pyodide 脚本；从 cookie 读 sidebar 状态。
- **页面**：`(chat)/page.tsx` 用 cookie 里的 `chat-model` 做默认模型，生成新 `id`，渲染 `<Chat>` + `<DataStreamHandler>`；`chat/[id]/page.tsx` 按 id 加载历史消息再渲染 Chat。
- **组件**：
  - `components/chat.tsx`：主聊天容器（输入、消息列表、模型选择等）。
  - `components/messages.tsx`、`message.tsx`：消息列表与单条消息。
  - `components/data-stream-handler.tsx`：消费流式数据，更新 UI（含自定义 data parts）。
  - `components/ai-elements/`、`components/elements/`：流式文本、推理、工具调用、引用等。
  - `components/artifact*.tsx`、`artifact-actions.tsx` 等：Artifact 展示与操作。
  - `components/ui/`：按钮、输入、对话框等基础 UI。

适合学习：**App Router 布局与数据流**、**服务端/客户端边界**、**流式 UI 的组装方式**。

### 2. API 层（Route Handlers）

| 路径 | 作用 |
|------|------|
| `POST /api/chat` | 创建/继续对话，流式返回（streamText + createUIMessageStream） |
| `GET/POST /api/chat/[id]/stream` | 可恢复流（resumable stream） |
| `POST /api/document` | 文档相关（与 Artifact 联动） |
| `POST /api/files/upload` | 文件上传（如 Vercel Blob） |
| `GET /api/history` | 聊天历史列表 |
| `POST /api/vote` | 消息点赞/点踩 |
| `POST /api/suggestions` | 建议（如编辑器内建议） |

重点在 **`app/(chat)/api/chat/route.ts`**：

- 用 Zod 校验 body（`postRequestBodySchema`），取 `id, message/messages, selectedChatModel, selectedVisibilityType`。
- `auth()` 校验登录；`entitlementsByUserType` + `getMessageCountByUserId` 做限流。
- 从 DB 取或创建 Chat，转换历史消息为 ModelMessage。
- `streamText` 使用 `getLanguageModel(selectedChatModel)`，挂载 **tools**（createDocument, updateDocument, getWeather, requestSuggestions）和 **systemPrompt**。
- 使用 **createUIMessageStream** / **createUIMessageStreamResponse** 输出流；可配合 `createResumableStreamContext` 做断线恢复。

适合学习：**AI SDK 的 streamText、tools、UIMessage 流**，以及 **权限与限流** 怎么和路由结合。

### 3. AI 层（lib/ai）

- **providers.ts**
  - 根据环境与配置选择：测试用 mock、有 `OPENAI_API_KEY` 用 OpenAI、否则用 **AI Gateway**。
  - `getLanguageModel(modelId)`：支持 reasoning 模型（带 `extractReasoningMiddleware`）。
  - `getTitleModel()`、`getArtifactModel()` 用于标题生成和 Artifact 生成。

- **models.ts**
  - 维护 `chatModels` 列表（Anthropic / OpenAI / Google / xAI / reasoning），以及 `modelsByProvider` 等，供前端模型选择器使用。

- **prompts.ts**
  - 系统提示词、RequestHints 等，在 chat route 里传给 `streamText`。

- **tools/**
  - `create-document`、`update-document`：创建/更新 Artifact（text/code/sheet/image），与 `lib/artifacts/server.ts` 和 DB 的 document 表联动。
  - `get-weather`：示例工具。
  - `request-suggestions`：和编辑器建议、suggestion 表相关。

- **entitlements.ts**
  - 按用户类型（如 guest / regular）限制每日消息数等，在 chat API 里使用。

适合学习：**多 Provider 抽象**、**中间件（reasoning）**、**Tool 定义与在 streamText 中的挂载**、**与业务（文档、建议）的衔接**。

### 4. 数据层（lib/db）

- **schema.ts**
  - **User**：id, email, password。
  - **Chat**：id, createdAt, title, userId, visibility (public/private)。
  - **Message / Message_v2**：chatId, role, content/parts, attachments。
  - **Vote / Vote_v2**：chatId, messageId, isUpvoted。
  - **Document**：id, createdAt, title, content, kind (text/code/image/sheet), userId。
  - **Suggestion**：documentId, originalText, suggestedText, description, isResolved, userId。
  - **Stream**：用于可恢复流。
  - 部分旧表标记为 DEPRECATED（Message/Vote 旧版）。

- **queries.ts**
  - 对上述表的 CRUD：getUser, createGuestUser, getChatById, saveChat, getMessagesByChatId, saveMessages, updateMessage, saveDocument，以及 vote、suggestion、stream 等。

- **migrations/**
  - Drizzle 生成的 SQL 迁移；`drizzle.config.ts` 指向 `schema.ts` 和 Postgres。

- **migrate.ts**
  - 应用迁移的逻辑，在 `pnpm build` 时通过 `tsx lib/db/migrate.ts` 执行。

适合学习：**Drizzle 的 schema 定义、关系与迁移**，以及 **如何在 API 里复用 queries**。

### 5. Artifact 系统（artifacts/ + lib/artifacts）

- **种类**：text、code、sheet、image；每种在 `artifacts/{kind}/` 下有 **client**（React 组件）和 **server**（生成/更新逻辑）。
- **lib/artifacts/server.ts**
  - 统一封装：根据 kind 调用对应的 `onCreateDocument` / `onUpdateDocument`，并调用 `saveDocument` 写 DB。
  - 与 AI 的 `createDocument` / `updateDocument` tool 通过 `dataStream` 和 session 协作。
- **components/artifact*.tsx**
  - 展示和切换当前 Artifact；与 `use-artifact.ts` 等 hooks 配合。

适合学习：**多类型内容（文本/代码/表格/图）的生成、编辑与持久化**，以及 **AI Tool 与 UI 的协作**。

### 6. 类型与流式协议（lib/types）

- **ChatMessage**：`UIMessage<MessageMetadata, CustomUIDataTypes, ChatTools>`，把 **metadata**、**自定义 data 类型**、**工具类型** 统一起来。
- **CustomUIDataTypes**：包括 `textDelta`、`imageDelta`、`sheetDelta`、`codeDelta`、`suggestion`、`appendMessage`、`id`、`title`、`kind`、`clear`、`finish`、`chat-title` 等，对应流式 payload 的 data part。
- **ChatTools**：对应 getWeather、createDocument、updateDocument、requestSuggestions 的 UI 工具类型。

适合学习：**AI SDK 的 UIMessage 与自定义 data part**，以及 **类型如何贯穿 API ↔ 前端**。

---

## 四、关键数据流（简化）

1. **用户发消息**
   前端 → `POST /api/chat`（body 含 id、message/messages、model、visibility）→ `auth()` → 限流 → 查/建 Chat、转 ModelMessage → `streamText(model, tools, systemPrompt)` → `createUIMessageStream` → 流式 Response。

2. **前端消费流**
   `DataStreamHandler` 等消费流，解析 tool calls 和 custom data（如 codeDelta、suggestion），更新 `DataStreamContext` 或直接驱动消息/Artifact 组件渲染。

3. **Artifact 创建/更新**
   Model 调用 `createDocument` / `updateDocument` → tool 内部通过 `dataStream` 写入 delta 或结果 → `lib/artifacts/server.ts` 调对应 kind 的 handler → `saveDocument` 入 DB；前端根据流更新 Artifact 视图。

4. **可恢复流**
   `createResumableStreamContext` + `after()` 在 Vercel 上把流状态持久化，`/api/chat/[id]/stream` 可据此恢复，对应 DB 的 Stream 表。

---

## 五、学习路径建议

1. **先跑通**
   - 按 README 配置 `.env.local`（Postgres、NextAuth、AI Gateway 或 OpenAI），`pnpm db:migrate` 后 `pnpm dev`。
   - 走一遍：注册/登录 → 新对话 → 发消息 → 切模型 → 看 Artifact（如让 AI 生成代码/表格）。

2. **再看请求链路**
   - `components/chat.tsx` 或 `multimodal-input` 发请求 → `app/(chat)/api/chat/route.ts` 的 POST 处理。
   - 重点：body 校验、auth、streamText 参数、tools 注册、createUIMessageStream 的用法。

3. **然后看 AI 抽象**
   - `lib/ai/providers.ts` 的 getLanguageModel / getTitleModel / getArtifactModel。
   - `lib/ai/tools/` 里一个 tool 的入参、出参、与 dataStream 的配合。
   - `lib/types.ts` 里 ChatMessage、CustomUIDataTypes 与流式 payload 的对应关系。

4. **接着看 DB 与 Artifact**
   - `lib/db/schema.ts` 和 `queries.ts` 里 Chat、Message、Document、Suggestion 的读写。
   - 选一种 Artifact（如 code）：`artifacts/code/client.tsx` + `server.ts`，以及 `lib/artifacts/server.ts` 的调用关系。

5. **最后看前端状态与 UI**
   - `DataStreamProvider` + `useDataStream`、`use-messages.tsx`、`use-artifact.ts`。
   - `components/data-stream-handler.tsx` 如何把流式数据变成 UI 更新。
   - `components/ai-elements/` 里 message、reasoning、tool 等元素的渲染。

6. **测试**
   - `tests/e2e/` 里 auth、chat、api、model-selector 的用例，了解关键路径的预期行为。

---

## 六、配置文件速览

- **next.config.ts**：开启 cacheComponents、配置 images.remotePatterns（如 Vercel Blob）。
- **drizzle.config.ts**：schema 路径、migrations 目录、Postgres URL（.env.local）。
- **biome.jsonc**：Lint/format 规则（与 .cursor/rules 中的 Ultracite 一致）。
- **.env.example**：列出 Postgres、NextAuth、AI Gateway/OpenAI、Blob 等变量，便于本地复现。
