# uni-ai-sdk

把 [`@ai-sdk/vue`](https://www.npmjs.com/package/@ai-sdk/vue) 搬到 uni-app x（蒸汽模式 / Vapor）上的适配层。业务侧 `useChat` 的写法和 `@ai-sdk/vue` 一致，只是换 import 路径。

**一个插件同时适配 H5 与 app-android**；iOS / 鸿蒙按 `utssdk/app-ios`、`utssdk/app-harmony` 的约定补一个分平台实现即可扩展（见文末）。

## 目录结构

```
uni_modules/uni-ai-sdk/
├── package.json              # 清单（dcloudext.type=uts，android 与 web 都声明支持）
├── index.ts                  # 业务入口：useChat / UniChatTransport / 垫片安装 / ai 工具函数转发
├── lib/
│   ├── polyfills.ts          # queueMicrotask / AbortController / web-streams-polyfill
│   ├── transport.ts          # UniChatTransport：调 uts 层取流 + 拼 SSE + 产出 UIMessageChunk
│   ├── sse.ts                # SSE 帧解析
│   └── use-chat.ts           # useChat 包装，签名与 @ai-sdk/vue 一致
└── utssdk/
    ├── interface.uts         # 能力声明：openStream / drainStream / streamStatusCode / ...
    ├── app-android/
    │   ├── config.json        # Android 原生配置（minSdkVersion 21）
    │   └── index.uts         # Android：uni.request(enableChunked) + 手写 UTF-8 增量解码
    └── web/
        └── index.uts         # Web：fetch + ReadableStream.getReader() + TextDecoder
```

两个平台各写一份实现，接口完全一致，所以 `lib/transport.ts` 里没有任何平台分支，只有一条消费路径。要再加端，只补 `utssdk/<platform>/index.uts`。

为什么业务入口是 `index.ts` 而能力层在 `utssdk/`：按 uts 插件规范，`import '@/uni_modules/uni-ai-sdk'` 会被解析到 `utssdk/`（平台目录优先于根 `index.uts`）。所以：

- `import '@/uni_modules/uni-ai-sdk'` → UTS 能力（供内部 transport 用）
- `import '@/uni_modules/uni-ai-sdk/index'` → 业务 API（页面里写这个）

## 快速开始

```bash
pnpm add @ai-sdk/vue ai web-streams-polyfill
```

```vue
<script setup lang="ts">
import { useChat, tool, jsonSchema, lastAssistantMessageIsCompleteWithToolCalls } from '@/uni_modules/uni-ai-sdk/index'

const chat = useChat({ api: 'https://your.api/chat' })
// chat.messages / chat.status / chat.error / chat.sendMessage / chat.regenerate / chat.stop / chat.clearError ...
</script>
```

要自己控制请求时，和 `@ai-sdk/vue` 一样传 `transport`：

```ts
import { useChat, UniChatTransport } from '@/uni_modules/uni-ai-sdk/index'

const transport = new UniChatTransport({
  api: 'https://your.api/chat',
  headers: () => ({ authorization: 'Bearer ' + token }),
  body: () => ({ model: 'deepseek-flash' }),
  debug: true
})
const chat = useChat({ transport })
```

`useChat` 支持 `@ai-sdk/vue` 的全部同名选项（`id`、`messages`、`onToolCall`、`sendAutomaticallyWhen`、`onError`、`onFinish`、`throttle` 等），另加 `api / headers / body / timeout / prepareSendMessagesRequest / debug`（不传 `transport` 时用于内部建一个）。

## 实现机制

`@ai-sdk/vue` 的 `useChat` 不做网络，它只做三件事：调 `ChatTransport.sendMessages()` 拿 `ReadableStream<UIMessageChunk>`、读流、把 chunk 归并成响应式 `messages`。所以只要补上「流」和「HTTP」，Vapor 的响应式照常工作。

1. **垫片（`lib/polyfills.ts`，模块加载即执行）**：`queueMicrotask`、`structuredClone`、`AbortController/AbortSignal`，以及 app 端缺失的 `ReadableStream/WritableStream/TransformStream`（`web-streams-polyfill`）。这是硬前置——`ai` 依赖的 `eventsource-parser` 在模块顶层就 `extends TransformStream`，不垫就加载期崩 `ReferenceError: TransformStream is not defined`。
2. **取流（`utssdk/<platform>/index.uts`）**：
   - Android：`uni.request({ enableChunked: true })` 的分片字节，UTS 侧手写 UTF-8 增量解码（没有 `TextDecoder`）。
   - Web：`fetch` + `res.body.getReader()`，`TextDecoder({stream:true})` 增量解码。
   - 两端都向外暴露同一组方法：`openStream / drainStream / streamStatusCode / streamHttpStatus / streamErrorText / closeStream`，内部都是「累积文本 + 状态机」。
3. **传输（`lib/transport.ts`）**：`openStream()` 发起请求后，每 20ms `drainStream()` 取走新文本，交给 SSE 解析器拼帧、`JSON.parse` 后 `controller.enqueue` 成 `UIMessageChunk`。
4. **SSE 解析（`lib/sse.ts`）**：按 `\n\n` 切帧、取 `data:` 行、跳过 `[DONE]`。chunk 原样透传，所以 AI SDK 的 UI 流协议（`start` / `start-step` / `text-start|delta|end` / `tool-input-*` / `tool-output-available` / `finish-step` / `finish` / `error`）全部照旧生效——**服务端用自定义协议时，只需要在自己的 `ChatTransport` 里把自定义格式转成这套 chunk 再 enqueue**。

## Android 端两个必须知道的跨语言坑

1. **UTS → JS 的回调只有第一次生效**。实测 UTS 侧 `onChunkReceived` 触发 12 次、logcat 里每条日志都在，JS 侧只进第 1 次，之后既无日志也无异常（被静默吞掉）。所以 native 路径是 **UTS 累积字符串 + JS 每 20ms `drainStream()` 拉一次**：JS → UTS 调用 + 返回字符串这个方向始终可靠，20ms 对逐字流式无可感知延迟。
2. **`Map<number, T>` 存句柄取不到**。JS 传来的整数会变成 Kotlin `Int`，UTS 内部 `seq` 是 `Double`，装箱类型不同导致 `HashMap.get` 永远 null。现改为数组按 `id - 1` 取。

## 扩展其他端

`utssdk/` 天然按平台分目录（`app-android` / `app-ios` / `app-harmony` / `web` / `mp-weixin` …），根 `utssdk/index.uts` 可选作为跨端入口。要加 iOS：

1. 新建 `utssdk/app-ios/index.uts`，按 `utssdk/interface.uts` 实现同样六个方法（用 `NSURLSession` 的 dataTask 增量回调，或 `uni.request` 的 chunked 能力）；
2. `package.json` 的 `platforms.client.uni-app-x.app.ios` 从 `"x"` 改成 `"√"`（`√`=支持，`x`=不支持，`-`=不确定）。

`lib/transport.ts` 不用动——它只依赖 `@/uni_modules/uni-ai-sdk` 这组接口，平台差异全在 `utssdk/` 里。

## 与 uni_modules / uts 插件规范的符合度

已按官方两份文档（`uni_modules` 目录规范、`uts-plugin` 插件规范）逐项核对，1.0.3 已修掉能修的部分：

| 检查项 | 规范要求 | 本插件 |
| --- | --- | --- |
| `package.json` | 必需，`id/displayName/version/description/keywords` 必填 | ✅ 齐备 |
| `id` 格式 | `作者ID-插件英文名称`，作者 ID 不得用 `uni`、`DCloud` 等关键字 | ⚠️ 现为 `uni-ai-sdk`，作者段就是 `uni`；本地插件不受影响，**上市场需改名** |
| `keywords` | 最多 5 个 | ✅ 已精简到 5 个 |
| `dcloudext.type` | HBuilderX 3.6+ 必填，uts 插件为 `uts` | ✅ `uts`（与官方模板一致） |
| `platforms` 标记 | `√` 支持 / `x` 不支持 / `-` 不确定 | ✅ 已从全 `-` 改为 android、web.chrome 标 `√`，ios/harmony/mp 标 `x` |
| `utssdk/interface.uts` | 必需 | ✅ |
| `utssdk/<platform>/index.uts` | 分平台目录，各一份实现 | ✅ `app-android`、`web` |
| `utssdk/app-android/config.json` | 官方模板有（`minSdkVersion`） | ✅ 已补 |
| `utssdk/web/package.json` | 可选，仅 web 端有 npm 依赖时需要 | ➖ 不需要（web 实现只用 `fetch`/`TextDecoder`） |
| `utssdk/index.uts` | 可选（跨平台入口） | ➖ 未提供，直接用分平台目录，规范允许 |
| 禁止文件 | 插件目录内不得有 `pages.json`/`manifest.json`/`App.uvue`/`uni.scss` | ✅ 均无 |
| 目录白名单 | 等价 uni-app 项目结构：`components/ pages/ static/ hybrid/ utssdk/ uniCloud/ wxcomponents/` + `package.json/readme.md/changelog.md/license.md/menu.json` | ⚠️ 包根 `index.ts` + `lib/` 不在这份清单里（实测可编译可运行，属于**非规范但可用**的布局；要严格贴合可挪到 `common/` 再改 import） |
| 依赖声明 | 其他 uni_modules 用 `uni_modules.dependencies`，npm 包用标准 `dependencies` | ✅ npm 依赖写在 `dependencies` |

## 已知限制

- `useObject` / `useCompletion` 用不了：它们内部直连 `fetch`，没有 transport 注入点。`useChat` 全部能力可用。
- `resumeStream()` 不报错但不会真的续传：`reconnectToStream()` 返回 `null`，除非服务端提供「按 chatId 重放未完成流」的端点。
- 只支持 `POST`；请求体默认 `{ id, messages, trigger, messageId, ...你的 body }`，与 `DefaultChatTransport` 对齐。
- 不支持小程序、iOS、鸿蒙（后两者可按上面步骤扩）。
- `utssdk/app-android/index.uts` 里有 `DEBUG` 常量，改 `true` 可在 logcat 打出响应头与前 6 个分片长度。
