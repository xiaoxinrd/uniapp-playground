# uts-ai-sdk-vue

> ⚠️ 改动本插件前必读 [AGENTS.md](./AGENTS.md)：`useChat` 公共契约已冻结——内部实现可自由演进，使用方式严格不变，业务代码永不改。

**「@ai-sdk/vue 原包 + 自定义 ChatTransport」路线**的实现：上层直接使用 `@ai-sdk/vue` 的 `Chat` 类（状态机、UIMessage 组装全部由官方包接管），本包提供：

1. **原生传输桥**（`utssdk/`）：web(fetch) + app-android(HttpURLConnection) 的回调式流式 API——收请求体、按 WHATWG SSE 规范分帧（`event`/`data`/`id`/`retry` 完整透出）、支持中断，不含任何业务协议
2. **`UniNativeChatTransport`**（`composables/uni-chat-transport.ts`）：实现 @ai-sdk 的 `ChatTransport` 接口，把原生桥事件经**可注入的协议解析器**装配为 `ReadableStream<UIMessageChunk>`
3. **`useChat`**（`composables/useChat.ts`）：@ai-sdk Chat 的薄封装，蒸汽模式组合式 API 直接可用
4. **Web 全局 polyfill**（`composables/polyfill.ts`）：ReadableStream / TransformStream / AbortController / structuredClone / queueMicrotask（Android 蒸汽模式 js 引擎缺失的浏览器全局）

## 依赖（应用 package.json，非本插件内置）

```bash
npm install @ai-sdk/vue@^2.0.0 ai@^5.0.0 web-streams-polyfill@^4.0.0
```

⚠️ polyfill 装载顺序有要求：`composables/useChat.ts` 的第一个 import 就是 polyfill（`ai` 包内部类定义时即引用 ReadableStream 全局）。

## 使用入口

**统一从 js 层桶入口导入**（平台无感，页面代码零平台分支）：

```ts
import { useChat } from '@/uni_modules/uts-ai-sdk-vue/composables'
```

平台适配链路：`useChat` → `UniNativeChatTransport` → 原生桥（插件根 = `utssdk/index.uts`，内部 `#ifdef` 分发：web → fetch 实现，app-android → HttpURLConnection 实现）。

⚠️ **为何 `useChat` 不从插件根 `@/uni_modules/uts-ai-sdk-vue` 导出**：插件根固定解析到 `utssdk/index.uts`，其在 app-android 端编译为 Kotlin，无法编译 `@ai-sdk/vue` 等 npm js 依赖；故插件根仅暴露原生桥（`startChatStream` / `stopChatStream`），js 层 API 统一走 `/composables`。

## 快速使用

```ts
import { useChat } from '@/uni_modules/uts-ai-sdk-vue/composables'

const chat = useChat({
    api: 'http://127.0.0.1:8787/api/chat',  // 返回 AI SDK v5 UI Message Stream 的服务端
    headers: null,
    body: null,
    protocol: null,   // 自定义 SSE 协议解析，见下文；null = 默认协议
    onError: null
})
```

```html
<view v-for="msg in chat.chat.messages" :key="msg.id">
    <text v-for="(part, i) in msg.parts" :key="i">{{ part.text }}</text>
</view>
<button @click="chat.send(text)">发送</button>
<button @click="chat.stop()">停止</button>
```

`chat.chat` 为 `@ai-sdk/vue` 的 `Chat` 实例：`messages / status / error` 是响应式 getter（可直接绑定模板）；`sendMessage / regenerate / stop / messages= []`（清空）均为实例方法/赋值。

## 自定义后端 SSE 协议

原生桥只做「网络 + 规范级 SSE 分帧 + 中断」，**一帧 SSE 事件如何变成 `UIMessageChunk` 由协议解析器决定**，通过 `useChat({ protocol })` 或 `UniNativeChatTransport({ protocol })` 注入：

```ts
import { useChat } from '@/uni_modules/uts-ai-sdk-vue/composables'

// 协议解析器契约
// interface SseProtocolParser {
//     reset?(): void                                  // 每轮请求开始时由 transport 调用（有状态解析器复位用）
//     parse(ev: SseStreamEvent): UIMessageChunk[]     // 一帧 → 0..n 个 chunk（isDone 命中的帧也会经过它，可补发收尾 chunk）
//     isDone?(ev: SseStreamEvent): boolean            // 流逻辑结束信号；缺省识别 data === '[DONE]'，命中后 transport 关流并中断连接
// }
//
// SseStreamEvent（原生桥按 SSE 规范分帧后的完整字段）：
// { event: string; data: string; id?: string; retry?: number }

// 示例一：内置 OpenAI Chat Completions 兼容协议（含 reasoning_content 扩展）
import { createOpenAiCompatProtocol } from '@/uni_modules/uts-ai-sdk-vue/composables'
const chat = useChat({ api: '...', protocol: createOpenAiCompatProtocol() })

// 示例二：任意自定义协议
const chat = useChat({
    api: '...',
    protocol: {
        isDone: (ev) => ev.data === '[DONE]' || ev.event === 'end',
        parse: (ev) => {
            if (ev.event === 'delta' && ev.data.length > 0) {
                return [{ type: 'text-delta', id: 'txt', delta: JSON.parse(ev.data).text }]
            }
            return []
        }
    }
})
```

实现参考 `composables/sse-protocol.ts`（默认协议 `uiMessageStreamProtocol` + OpenAI 兼容实现）。注意：**有状态解析器请用工厂函数创建**（同一 transport 的多轮请求复用同一实例，transport 会在每轮开始时调用 `reset()`）。

## 真实 LLM 接入（OpenAI 兼容协议，智谱 / DeepSeek / Moonshot 通用）

H5 端直连第三方 LLM 会有 CORS 限制，且 key 不应打进客户端包。实验室提供零依赖透传代理（`server/mock-stream-server.mjs`）：

```bash
cp uts-vapor-lab/.env.example uts-vapor-lab/.env   # 填 LLM_API_KEY / LLM_BASE_URL / LLM_MODEL
node server/mock-stream-server.mjs                 # 代理端点 http://127.0.0.1:8787/api/llm/chat
```

- 代理做三件事：UIMessage(parts) → OpenAI messages 映射、注入 `Authorization`（key 只在服务端）、SSE 原样透传
- 上游参数（`model` / `temperature` / `thinking` 等）通过 `useChat({ body })` 顶层字段透传
- 演示页：`pages/chat3/chat3`（`protocol: createOpenAiCompatProtocol()`）；Android 模拟器把 api 改为 `http://10.0.2.2:8787/api/llm/chat`
- 切换 DeepSeek 等厂商只需改 `.env` 的 `LLM_BASE_URL` / `LLM_MODEL`，页面零改动

## 合约测试

`tests/` 自包含全部测试资产（场景清单 `chat-scenarios.ts` / 确定性回显桥 `mock-bridge.ts` / transport 单元测试 / SSE 协议层单元测试 / 合约适配器 `contract-harness.ts`），由 `pages/tests/plugin-tests` 页面执行：5 个合约场景（发送/多轮/重新生成/停止/清空，mock 离线流）+ transport 单元测试 + 协议层单元测试。

## 平台实测状态（2026-12-19，HBuilderX 5.39）

- **编译**：Android 蒸汽模式 ✅（`ai` → @ai-sdk/gateway → @vercel/oidc 的 CJS 浏览器变体会让 uts 的 Rollup 解析失败；工程内 `shims/patch-oidc.mjs` 已通过 package.json postinstall 自动将其替换为 ESM 桩，npm 重装后自动生效）
- **H5**：合约测试 14/14 通过（5 场景 + 4 单元测试 × 双断言），含 Chat 管线集成
- **Android 运行时**：应用启动、页面渲染（含 Chat 实例创建）✅；完整合约测试未能在**模拟器**上执行完毕——ARM 翻译层跑重度 npm 包（zod + ai）导致主线程持续高负载、反复 ANR（环境性能问题，非功能错误）。建议在真机上运行合约测试页验证
- **已修坑**：transport 返回的 ReadableStream 必须用「全局」类构造（polyfill ponyfill 类与 @ai-sdk 内部原生 TransformStream 跨实例混用会抛 `member 'readable' that is not a ReadableStream`）；Android js 引擎无 `URL` 全局，polyfill 内含最小 URL 实现

> ⚠️ 0.2.0 起桥事件契约变更：payload 事件由 `{ type, payload }` 改为完整 SSE 帧 `{ type, event, data, id?, retry? }`，SSE 分帧行为对齐规范（事件以空行分界，多行 data 以 \n 连接）；js 层新增可注入协议解析器。详见 changelog.md。
