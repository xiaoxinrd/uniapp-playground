# uts-ai-sdk

**@ai-sdk/vue 官方行为对齐的 uni-app x 适配层**（二代，取代 uts-ai-sdk-vue 的精简重写）：

> ⚠️ 改动本插件前必读 [AGENTS.md](./AGENTS.md)：useChat 契约冻结、transport 命名规则、SSE 层替换点。

```ts
import { useChat } from '@/uni_modules/uts-ai-sdk/composables'   // ★ 入口固定带 /composables（纯 js 插件，根路径不可导入）

const chat = useChat({ api: 'http://127.0.0.1:8787/api/llm/chat', body: { model: 'glm-4.6' } })
// chat.messages / chat.status / chat.error —— 官方 Chat 响应式 API，直接绑定模板
// chat.sendMessage({ text }) / chat.regenerate() / chat.stop() / chat.messages = []
```

## 架构（自上而下，替换点均为官方标准）

```
useChat（官方 Chat 类；本插件仅做默认 transport 注入 + polyfill 顺序控制）
  → ChatTransport（官方接口）
      ├─ 预设：lucis-openai-chat-transport = lucis-sse 层 + OpenAI Chat Completions 流协议（内置解析）
      └─ 自定义：实现官方 ChatTransport 传入 useChat（协议解析随 transport 自带）
          └─ SseConnector（SSE 层唯一接入面；默认 lucis-sse，可整体替换）
```

- **协议解析在 transport 内**（官方标准做法，单份 js 实现）：OpenAI 流块 → UIMessageChunk（start/reasoning-*/text-*/finish-*，兼容 reasoning_content），`[DONE]` 哨兵由 lucis-sse terminal 帧识别
- **SSE 层可替换**：换库只需实现 `SseConnector` 注入 connector（复用协议逻辑），或完全自定义 ChatTransport
- **无自有 utssdk**：原生层完全委托 [lucis-sse](../lucis-sse/)（Android/iOS/Harmony/Web/微信，`@UTSJS.keepAlive` 保证回调多次触发——uts-ai-sdk-vue 0.3.0 流式停摆的官方解法）

## 依赖（应用 package.json，非本插件内置）

```bash
npm install @ai-sdk/vue@^2.0.0 ai@^5.0.0 web-streams-polyfill@^4.0.0
```

⚠️ polyfill 装载顺序：`composables/index.ts` 第一个 import 即 polyfill，从本入口导入即安全。

## 与 uts-ai-sdk-vue（一代）的差异

| | uts-ai-sdk-vue（一代） | uts-ai-sdk（本包） |
|---|---|---|
| transport 协议 | SseProtocolParser 可注入（非官方抽象） | 官方 ChatTransport 内置协议（已删该抽象） |
| 预设流协议 | AI SDK v5 UI Message Stream | OpenAI Chat Completions（命名规则：`<sse层>-<协议>-chat-transport`） |
| 原生层 | 自研 utssdk 桥（队列+拉取绕回调失效） | lucis-sse（`@UTSJS.keepAlive` 正面解决） |
| useChat 返回 | ChatController 包装 | 官方 Chat 实例原样 |
| 其他 SSE 层 | 需改桥 | 实现 SseConnector 注入或新 transport |

## 测试

`tests/`：transport 单元测试 9 用例（协议解析/终止帧/请求组装/错误/abort/多轮复位/续传占位）+ 合约场景 5 场景（`contract-harness` + `MockSseConnector`），经 `pages/tests/plugin-tests` 页面执行。

## 平台实测状态

- Node：单测 9/9 + 合约场景（2026-12-21，HBuilderX 外验证）
- H5 / Android 实机：待验证（chat4 页 + 测试页真实 LLM 按钮）
