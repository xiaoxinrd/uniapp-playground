# uts-ai-sdk

`@ai-sdk/vue` v5 在 uni-app x 蒸汽模式（vapor）下的 UTS 插件等价实现，提供流式对话（useChat）能力。

- **平台**：web(H5)、app-android（编译为 Kotlin 原生）
- **蒸汽模式**：页面运行于 js 引擎，响应式封装 `composables/useChat.uts` 双端通用
- **传输协议**：AI SDK v5 UI Message Stream（SSE），服务端可用 Vercel AI SDK 或任意语言自建
- **内置 `mock` 传输**：无需后端即可联调

## 快速使用（推荐，等价 @ai-sdk/vue 的 useChat）

```uts
// pages/xxx/xxx.uvue（蒸汽模式组合式 API）
import { useChat } from '@/uni_modules/uts-ai-sdk/composables/useChat.uts'

const chat = useChat({
    api: 'mock',              // 'mock' 离线联调；接入真实后端改为端点地址
    id: '',                   // 会话 id，留空自动生成
    headers: null,            // 额外请求头，如 { "Authorization": "Bearer xxx" }
    body: null,               // 额外请求体，如 { "model": "gpt-4o" }
    initialMessages: null,    // 历史会话恢复
    onError: null             // 错误回调 (code, message) => void
})
```

```html
<view v-for="msg in chat.state.messages" :key="msg.id">
    <text v-for="(part, i) in msg.parts" :key="i">{{ part.text }}</text>
</view>
<input v-model="text" />
<button @click="chat.send(text)">发送</button>
<button @click="chat.stop()">停止</button>
```

> 注意：UTS 不支持解构，请整体持有 `chat`，通过 `chat.state.xxx` 绑定、`chat.send()` 等方法操作。

## 直接使用底层 API（回调式，等价 @ai-sdk v5 的 Chat 类）

```uts
import { createChat } from '@/uni_modules/uts-ai-sdk'

const session = createChat({
    id: '',
    transport: { api: 'https://your-host/api/chat', headers: null, body: null },
    initialMessages: null
})
session.onStateChange((event) => {
    // event.status: 'ready' | 'submitted' | 'streaming' | 'error'
    // event.messages: UIMessage[]
    // event.error: { code, message } | null
})
session.sendMessage('你好')
```

## 请求 / 响应协议

- **请求**：`POST {api}`，JSON 体 `{ id, trigger: "submit-message", messages, ...transport.body 扩展字段 }`，`messages` 为含 `parts` 的 UIMessage 数组
- **响应**：SSE，每个 `data:` 为一个协议事件，以 `data: [DONE]` 结束：

```
data: {"type":"start","messageId":"..."}
data: {"type":"start-step"}
data: {"type":"text-start","id":"p1"}
data: {"type":"text-delta","id":"p1","delta":"你"}
data: {"type":"text-end","id":"p1"}
data: {"type":"finish-step"}
data: {"type":"finish"}
data: [DONE]
```

支持 `reasoning-start/delta/end`（深度思考）、`error` 事件；`start-step`、`source-*`、`data-*` 等 v0.1 忽略；v4 的 `textDelta` 字段名做了兼容。

## 错误码

| 错误码 | 含义 |
|---|---|
| 9050001 | 网络请求失败（连接失败、超时、断开） |
| 9050002 | HTTP 状态码非 2xx |
| 9050003 | 流协议解析失败 |
| 9050004 | 请求被取消（stop / 断开） |
| 9050005 | 服务端返回 error 事件 |
| 9050006 | 当前平台不支持 |

## 编译适配提示（已在 HBuilderX 5.39 + Android 17 模拟器实测通过）

以下是本插件开发过程中真实踩过并修复的坑，做类似 UTS 插件时同样适用：

1. **uts2kt 下 interface 不能用对象字面量创建**（`Interface does not have constructors`）：跨编译目标的数据模型请用 `class` + 构造器（本插件 UIMessage/UIMessagePart/ChatErrorInfo/ChatStateEvent/ChatOptions 均为 class），interface 仅保留给函数类型与含方法的契约
2. **uts2js → 原生插件的参数传不了 typed interface**（`UTSJSONObject cannot be cast to XxxOptions`）：js 引擎侧调用原生插件函数时传普通对象，桥接不会自动转换 interface 参数。公开 API 应收 `UTSJSONObject`，在插件内部解析成 typed 模型（见 `core/chat-core.uts` 的 `parseChatOptions`）
3. **main.uts 的 createApp 必须 `return { app }`**：返回 `createSSRApp(App)` 本身会在运行时报 `Cannot read properties of undefined (reading 'mount')`；官方模板写法是 `const app = createSSRApp(App); return { app }`
4. **uni-app x 工程根目录必须有 index.html**（web 平台编译必需，官方模板可参考）
5. **manifest.json 的 appid 不能为空**：为空时调试基座拉取资源后无法启动应用（提示 application resources are not detected）
6. **HBuilderX 版本**：Android 蒸汽模式需 5.21+（本工程用 5.39 实测）；Web 端蒸汽模式需 5.41+，5.39 下 web 走 VDOM 模式编译
7. **Android 权限**：联网依赖应用自身的 INTERNET 权限（默认模板已含）
8. **调试基座 PullDebugActivity 偶发 ANR**：是基座拉取通道的问题，与插件无关；资源同步成功后直接从桌面启动器进入应用即可，应用本身不受影响

## v0.1 未包含

- tool calls、消息附件（attachments）、`useCompletion`、`useEmbedding`
- iOS / 鸿蒙平台实现（目录结构已预留，可按 interface.uts 契约扩展）
