# uts-ai-sdk-vue

**「@ai-sdk/vue 原包 + 自定义 ChatTransport」路线**的实现：上层直接使用 `@ai-sdk/vue` 的 `Chat` 类（状态机、UIMessage 组装、协议解析全部由官方包接管），本包只提供：

1. **原生传输桥**（`utssdk/`）：web(fetch) + app-android(HttpURLConnection) 的回调式流式 API——收请求体、吐 SSE 负载、支持中断，不含任何状态机
2. **`UniNativeChatTransport`**（`composables/uni-chat-transport.ts`）：实现 @ai-sdk 的 `ChatTransport` 接口，把原生桥事件装配为 `ReadableStream<UIMessageChunk>`
3. **Web 全局 polyfill**（`composables/polyfill.ts`）：ReadableStream / TransformStream / AbortController / structuredClone / queueMicrotask（Android 蒸汽模式 js 引擎缺失的浏览器全局）

与姊妹包 `uts-ai-sdk`（协议级重写版，状态机在原生侧）是**同场景双实现**：两包共用 `tests/chat-scenarios.ts` 合约场景清单，各自通过即保证功能一致。

## 依赖（应用 package.json，非本插件内置）

```bash
npm install @ai-sdk/vue@^2.0.0 ai@^5.0.0 web-streams-polyfill@^4.0.0
```

⚠️ polyfill 装载顺序有要求：`composables/useChat.ts` 的第一个 import 就是 polyfill（`ai` 包内部类定义时即引用 ReadableStream 全局）。

## 快速使用

```ts
import { useChat } from '@/uni_modules/uts-ai-sdk-vue/composables/useChat'

const chat = useChat({
    api: 'http://127.0.0.1:8787/api/chat',  // 返回 AI SDK v5 UI Message Stream 的服务端
    headers: null,
    body: null,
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

## 与 uts-ai-sdk 的选择建议

| | uts-ai-sdk（重写版） | uts-ai-sdk-vue（本包） |
|---|---|---|
| 状态机位置 | 原生侧（自研） | @ai-sdk 官方 Chat 类 |
| 功能面 | useChat 核心链路 | 随 @ai-sdk 上游（tool calls、多步等） |
| 上游同步 | 手动 | 自动（npm 升级） |
| 依赖 | 零 | @ai-sdk/vue + ai + web-streams-polyfill |
| 编译链风险 | 低 | 中（npm 在蒸汽模式 js 引擎的运行需按 HBuilderX 版本验证） |

两包共用合约测试（`pages/tests/plugin-tests`）保证功能一致。

## 平台实测状态（2026-12-19，HBuilderX 5.39）

- **编译**：Android 蒸汽模式 ✅（`ai` → @ai-sdk/gateway → @vercel/oidc 的 CJS 浏览器变体会让 uts 的 Rollup 解析失败；工程内 `shims/patch-oidc.mjs` 已通过 package.json postinstall 自动将其替换为 ESM 桩，npm 重装后自动生效）
- **H5**：合约测试 14/14 通过（5 场景 + 4 单元测试 × 双断言），含 Chat 管线集成
- **Android 运行时**：应用启动、页面渲染（含 Chat 实例创建）✅；完整合约测试未能在**模拟器**上执行完毕——ARM 翻译层跑重度 npm 包（zod + ai）导致主线程持续高负载、反复 ANR（环境性能问题，非功能错误）。建议在真机上运行合约测试页验证
- **已修坑**：transport 返回的 ReadableStream 必须用「全局」类构造（polyfill ponyfill 类与 @ai-sdk 内部原生 TransformStream 跨实例混用会抛 `member 'readable' that is not a ReadableStream`）；Android js 引擎无 `URL` 全局，polyfill 内含最小 URL 实现
