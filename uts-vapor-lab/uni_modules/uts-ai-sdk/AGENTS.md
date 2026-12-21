# AGENTS.md —— uts-ai-sdk 公共契约与改动规则

**一句话：对齐官方 @ai-sdk/vue（Chat 类）的行为标准；useChat 使用方式严格固定；SSE 层与上游协议均可替换（命名规则见 1.3）。**

本文件是本插件最强约束。任何改动（AI 助手或人类）动手前先读本文件；改完按「验收清单」自查。

## 1. 冻结的公共契约（不可变，破坏 = 重大事故）

### 1.1 唯一入口与 useChat（官方 Chat 签名）

```ts
// ★ 唯一页面入口，永远不变（★ 必须带 /composables 深路径，不能只写插件根）：
import { useChat } from '@/uni_modules/uts-ai-sdk/composables'

const chat = useChat({
    api: 'http://...',            // 可选；未传 transport 时构造预设 transport
    headers: null,                // 可选；同上
    body: null,                   // 可选；顶层合并进请求体（model/temperature/thinking 等）
    transport: undefined,         // 可选；官方 ChatTransport<UIMessage> 接口（传入则 api/headers/body 不生效）
    onError: null,                // 可选；其余官方 ChatInit 字段（id/messages/onFinish/onToolCall...）原样透传
})
// 返回官方 Chat<UIMessage> 实例（100% 官方公开面，无任何包装）：
//   chat.messages / chat.status / chat.error   响应式，模板直接绑定
//   chat.sendMessage({ text }) / chat.regenerate() / chat.stop()
//   chat.messages = []（清空）/ chat.clearError()
```

**背景**：安装的 `@ai-sdk/vue` v2.0.x 未导出 `useChat`，官方公开面即 `Chat` 类。本封装只做两件事：默认 transport 注入 + polyfill 加载顺序控制。**返回对象禁止包装/改型**，业务代码使用的全部是官方 Chat API。

**入口为何带 `/composables` 深路径**：本插件无自有 utssdk（原生层委托 lucis-sse），而 HBuilderX 对 uni_modules **根路径**导入只解析 `utssdk/index.uts`——纯 js 插件从根导入会报 `Cannot find module`。因此对外入口固定为 `@/uni_modules/uts-ai-sdk/composables`（桶文件 index.ts），任何文档/页面不得写成插件根路径。

### 1.2 transport（官方接口 = 唯一扩展点，SseProtocolParser 类抽象禁止）

- 预设：`createLucisOpenAiChatTransport({ api, headers?, body?, connector? })` = **lucis-sse 层 + OpenAI Chat Completions 流协议**（`data = {"choices":[{"delta":{...}}]}`，`[DONE]` 哨兵，兼容 `reasoning_content`）；
- 自定义协议（如 AI SDK v5 UI Message Stream）：**按 1.3 命名规则新增一个 transport**，协议解析内置其中（官方标准做法）；
- 自定义 SSE 层：实现 `SseConnector`（`start(request, handlers) → { abort() }`）注入 connector，复用协议逻辑；
- 请求体组装对齐官方 DefaultChatTransport：`{ id, trigger, messageId?, messages }` + options.body 顶层合并；
- `reconnectToStream` 返回 null（暂不支持续传；lucis-sse Last-Event-ID 能力留作增强）。

### 1.3 transport 命名规则（强制）

`composables/transports/` 下的文件 / 类 / 工厂名 = `<sse层>-<上游协议>-chat-transport`：

| 文件 | 类 | 工厂 | 含义 |
|---|---|---|---|
| `lucis-openai-chat-transport.ts` | `LucisOpenAiChatTransport` | `createLucisOpenAiChatTransport` | lucis-sse + OpenAI 流协议（**当前预设**） |
| （示例）`lucis-uims-chat-transport.ts` | `LucisUimsChatTransport` | `createLucisUimsChatTransport` | lucis-sse + AI SDK v5 UI Message Stream |
| （示例）`xxx-openai-chat-transport.ts` | ... | ... | 其他 SSE 层 + OpenAI 协议 |

协议解析内置在各自 transport 中；**每个 transport 内置解析器必须在每轮 sendMessages 开始时 reset**（有状态：started/textId/reasoningId/finished）。

### 1.4 SseConnector 契约（SSE 层唯一接入面）

```ts
interface SseConnector { start(request: SseRequest, handlers: SseStreamHandlers): SseConnection }
// request: { url, method, headers(Record), body(string|null) } —— 原语 + Record
// handlers: onMessage(帧) / onTerminal(终止帧) / onError({message, code}) / onComplete({reason, ...})
// connection: { abort() }
```

依赖的 lucis-sse 行为：`@UTSJS.keepAlive` 保证回调多次触发（**缺它则 Android 端回调首次后静默失效**，曾致 uts-ai-sdk-vue 0.3.0 流式停摆）；terminal 帧（`[DONE]`）识别；批量回调（onMessageBatch）可作性能优化。

### 1.5 平台无感承诺

页面代码零平台分支（web / app-android 由 lucis-sse 承担；iOS / HarmonyOS 随 lucis-sse 就绪）。本插件**无自有 utssdk**——原生层完全委托 lucis-sse。

## 2. 内部实现自由度（可随意变化）

- transport 内部的解析器实现细节、错误文案（语义不变）
- polyfill 内容（js 引擎缺浏览器全局时的兜底集合）
- lucis-sse 连接参数调优（超时/缓冲/批量）
- **新增** UseChatOptions 可选字段（默认行为必须等价于不传）

## 3. 已知运行时约束（教训沉淀，改动时强制遵守）

1. **polyfill 必须先于 `@ai-sdk/vue` 求值**：`composables/index.ts` 第一个 import 就是 polyfill；使用方从本入口导入即安全。
2. **ReadableStream 必须用「全局」类构造**（polyfill ponyfill 与 @ai-sdk 内部原生 TransformStream 跨实例混用会抛 `member 'readable' that is not a ReadableStream`）。
3. **UTS 边界（若未来加 UTS 代码）**：参数只允许可空原语 + JSON 字符串；UTS 数组方法用 `push` 而非 `add`（web 端无 add）；可空返回值（charCodeAt 等）先判空再运算；js 回调多次调用需 `@UTSJS.keepAlive`。
4. **@ai-sdk/vue v2.0.x 无 useChat 导出**——勿尝试 `import { useChat } from '@ai-sdk/vue'`。

## 4. 验收清单（每次改动后全部执行）

1. **类型检查**：临时 tsconfig（`strict` + `verbatimModuleSyntax` + `@/uni_modules/lucis-sse` 桩）跑 tsc → 0 错误；类型一律 `export type` / `import type`（桶入口值语法导出 interface 会让 H5 ESM 直接 SyntaxError）。
2. **单元测试**：`tests/transport.test.ts`（9 用例）Node + tsx 下全部通过（mock connector）。
3. **合约场景**：`tests/chat-scenarios.ts` 5 场景经 `contract-harness.ts` 通过（页面 `pages/tests/plugin-tests` 执行）。
4. **真实 LLM（可选，平台实机验收）**：测试页真实 LLM 按钮 / chat4 页（经本机 `/api/llm/chat` 代理，前置：`server/mock-stream-server.mjs` + adb reverse）。
5. 破坏契约的变更：`changelog.md` 记 major 版本 + 迁移说明，且必须更新本文件 1.x 节。
