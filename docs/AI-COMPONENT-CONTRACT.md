# AI 与组件的契约：AI 如何知道要返回什么数据

## 核心结论

**AI 完全不知道 React 组件的存在。** 它只知道「工具」的接口（名称、描述、入参 schema）和系统提示词里的规则。  
前端组件是按照「工具返回的数据形状」来写的，和 AI 之间没有直接约定，**工具定义 + 系统提示 = 唯一契约**。

---

## 1. AI 能看到什么

AI 在对话时只能看到两类东西：

### 1.1 工具定义（Tool Definition）

在 `streamText` 里注册的 tools 会变成「可调用的函数」暴露给模型，每个工具包含：

- **name**：如 `createDocument`、`updateDocument`
- **description**：自然语言说明（模型用这个决定何时调用、传什么）
- **inputSchema**：Zod schema，模型必须按这个结构填参数

例如 `createDocument`（`lib/ai/tools/create-document.ts`）：

```ts
tool({
  description: "Create a document for a writing or content creation activities. ...",
  inputSchema: z.object({
    title: z.string(),
    kind: z.enum(artifactKinds),  // ["text", "code", "sheet"]
  }),
  execute: async ({ title, kind }) => { ... },
});
```

所以模型只知道：

- 可以调用 `createDocument`
- 必须传 `title`（string）和 `kind`（只能是 `"text"` | `"code"` | `"sheet"`）
- 不知道 `kind` 对应哪个 UI、不知道有 TextEditor/CodeEditor/SpreadsheetEditor

### 1.2 系统提示词（System Prompt）

`lib/ai/prompts.ts` 里的 `artifactsPrompt` 用自然语言告诉模型「什么时候用哪个工具、怎么选 kind」：

- 何时用 `createDocument`：写长内容、代码、用户要保存的内容等
- 何时不用：纯解释、闲聊等
- 何时用 `updateDocument`：用户要求改已有文档，且不要刚创建完就立刻改
- **写代码时用 artifacts，且默认 Python** → 模型会倾向于选 `kind: "code"`

所以「AI 知道能返回 text/code/sheet」来自：**schema 里的 `kind` 枚举 + 这段提示词**，而不是组件。

---

## 2. 数据流：从 AI 到组件

整体顺序是：

```
用户说「写一段 Python 算阶乘」
    ↓
模型根据 prompt 决定：用 createDocument，kind="code", title="..."
    ↓
调用 createDocument({ title: "...", kind: "code" })
    ↓
服务端 execute：
  - 根据 kind 选 codeDocumentHandler（lib/artifacts/server.ts）
  - codeDocumentHandler 内部用 streamObject({ schema: { code: string } }) 生成代码
  - 一边生成一边 dataStream.write({ type: "data-codeDelta", data: chunk })
  - 最后 return { id, title, kind, content: "..." }
    ↓
前端：
  - 消息里带 tool result：{ id, title, kind }
  - DataStreamHandler 收到 data-id / data-title / data-kind / data-codeDelta
  - artifact (code/client) 的 onStreamPart 处理 data-codeDelta，拼到 content
  - DocumentPreview 根据 document.kind 选 CodeEditor，把 content 塞进去
```

所以：

- **AI 只负责**：选工具 + 填好 `title`、`kind`（以及 update 时的 `id`、`description`）
- **服务端**：按 `kind` 选 handler，用 LLM 生成内容，并按约定往 dataStream 写 `data-*`（见下）
- **前端**：按 `kind` 选编辑器，按 `data-*` 更新 artifact 状态；组件只消费「已有的数据结构」

---

## 3. 契约的具体形状

### 3.1 工具 ↔ 服务端

- **createDocument**  
  - 入参：`title`, `kind`（来自 schema）  
  - 服务端用 `documentHandlersByArtifactKind` 找到对应 handler，执行 `onCreateDocument`  
  - 每个 handler 自己决定怎么生成内容、写哪些 `data-*`（见 `lib/artifacts/server.ts` 和 `artifacts/*/server.ts`）

- **updateDocument**  
  - 入参：`id`, `description`  
  - 服务端查文档得到 `kind`，再选同一个 handler 的 `onUpdateDocument`，同样往 dataStream 写 `data-*`

### 3.2 服务端 ↔ 前端（Data Stream）

约定在 `lib/types.ts` 的 `CustomUIDataTypes` 里：

| 类型 | 含义 | 谁写 | 谁消费 |
|------|------|------|--------|
| `data-id` | 新文档 id | createDocument execute | DataStreamHandler → setArtifact.documentId |
| `data-title` | 文档标题 | createDocument execute | DataStreamHandler → setArtifact.title |
| `data-kind` | text / code / sheet | createDocument execute | DataStreamHandler → setArtifact.kind |
| `data-clear` | 清空内容 | createDocument/updateDocument | DataStreamHandler → content = "" |
| `data-finish` | 流结束 | createDocument/updateDocument | DataStreamHandler → status = "idle" |
| `data-textDelta` | 文本片段 | text handler | text artifact onStreamPart → content += data |
| `data-codeDelta` | 代码片段 | code handler | code artifact onStreamPart → content += data |
| `data-sheetDelta` | 表格片段 | sheet handler | sheet artifact onStreamPart → content += data |
| `data-suggestion` | 建议 | requestSuggestions | text artifact onStreamPart → metadata.suggestions |

每种 artifact（text/code/sheet）的 `onStreamPart` 只处理自己关心的 `data-*`；DocumentPreview 再根据 `document.kind` 选 Editor（TextEditor / CodeEditor / SpreadsheetEditor）。

### 3.3 前端组件期望的数据

- **DocumentPreview**（`components/document-preview.tsx`）  
  - 从 `document: { id, title, kind, content }` 或 artifact 状态里拿 `kind`、`content`  
  - 按 `kind` 渲染对应 Editor，传 `content`、`status` 等

- **各 Editor**  
  - 只关心：`content`（string）、`status`（streaming/idle）等  
  - 不关心这些数据是「AI 直接给的」还是「data-* 流拼出来的」

所以：**AI 不知道这些组件；组件也不知道 AI，只认「工具结果 + data stream 的约定」**。

---

## 4. 小结

| 问题 | 答案 |
|------|------|
| AI 如何知道要返回什么数据？ | 它只负责选工具和填参数；返回的「数据」是服务端 execute 里根据 `kind` 生成并写入 dataStream 的。 |
| AI 如何知道各组件能力？ | 不知道。它只知道工具描述和 `kind` 枚举；选 text/code/sheet 靠的是 prompt 里的规则。 |
| 契约在哪里？ | 工具定义（description + inputSchema）+ 系统提示词 = 对 AI 的契约；CustomUIDataTypes + document.kind/content = 对前端的契约；服务端在中间对齐这两边。 |

若要扩展（例如新增一种文档类型）：

1. 在 `artifactKinds` 和 schema 里加上新 kind。
2. 在 `documentHandlersByArtifactKind` 里加新 handler（写对应的 `data-*`）。
3. 在 `CustomUIDataTypes` 和对应 artifact 的 `onStreamPart` 里处理新 `data-*`。
4. 在 DocumentPreview 里按 `document.kind` 渲染新 Editor。
5. 在 `artifactsPrompt` 里用自然语言告诉模型：什么时候用这个新 kind。

这样 AI 仍然不需要知道任何组件，只要遵守「工具 + prompt」的契约即可。
