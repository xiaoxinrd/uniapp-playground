# @ai-sdk/vue × uni-app x 蒸汽模式（Vapor）验证报告

分三轮：

- **第一轮（直连）**：`useChat({ api })` 直接跑 → **不行**，编译能过，加载期就崩。
- **第二轮（自写 ChatTransport + uni.request 分片）**：`useChat({ transport })` → **核心功能全部跑通，9 个场景 8 PASS / 0 FAIL**，只余一处结构性限制（断流续传 `resumeStream`）。
- **第三轮（本轮，已产品化）**：把这套方案封装成两个 `uni_modules`（UTS 插件 + TS 适配层），业务侧写法和 `@ai-sdk/vue` 一致 → **H5 与 app-android 双端各 7 PASS / 0 FAIL**。

环境：HBuilder V 5.39（`D:\Tools\HBuilderV`）、uni-app x 蒸汽模式（`"vapor": true`）、`@ai-sdk/vue@4.0.204` + `ai@7.1.14`、Android 模拟器 API 37 / x86_64。

---

## 〇、第三轮：封装成 uni_modules 插件（本轮产物）

### 结构（单包多端）

按 uts 插件规范，一个包就能两端通用：`utssdk/` 按平台分目录，业务 TS 层放在包内。

```
uni_modules/uni-ai-sdk/
├── package.json              # dcloudext.type=uts，H5 + app-android 都声明支持
├── index.ts                  # 业务入口：第一行 import './lib/polyfills'，再导出 useChat 等
├── lib/
│   ├── polyfills.ts          # queueMicrotask / AbortController / web-streams-polyfill
│   ├── transport.ts          # UniChatTransport（无平台分支，只调 uts 接口）
│   ├── sse.ts                # SSE 帧解析
│   └── use-chat.ts           # useChat 包装，签名与 @ai-sdk/vue 一致
└── utssdk/
    ├── interface.uts         # 能力声明：openStream / drainStream / streamStatusCode / ...
    ├── app-android/index.uts # Android：uni.request(enableChunked) + 手写 UTF-8 增量解码
    └── web/index.uts         # Web：fetch + ReadableStream.getReader() + TextDecoder
```

**入口有两条，各自解析到不同文件**（这是 uts 插件的规范，不是绕路）：

| import 路径 | 解析到 | 谁用 |
| --- | --- | --- |
| `@/uni_modules/uni-ai-sdk` | `utssdk/<平台>/index.uts`（平台目录优先于根 `index.uts`） | 插件内部 transport 取原生能力 |
| `@/uni_modules/uni-ai-sdk/index` | 包根 `index.ts` | 业务页面 |

两端真正共用同一套接口：`openStream / drainStream / streamStatusCode / streamHttpStatus / streamErrorText / closeStream`，`lib/transport.ts` 里没有任何平台分支。后续加 iOS，只补 `utssdk/app-ios/index.uts` + 改 `platforms` 标记，`lib/` 不用动。

业务侧写法和 `@ai-sdk/vue` 完全一致，只有 import 路径带 `/index`：

```ts
import { useChat, tool, jsonSchema } from '@/uni_modules/uni-ai-sdk/index'

const chat = useChat({ api: 'https://your.api/chat' })
// 或完全自定义传输：useChat({ transport: new UniChatTransport({ api, headers, body }) })
```

两端都在 `utssdk/` 里有实现：Android 用 `uni.request` 的 chunked 分片，Web 用 `fetch` + `ReadableStream.getReader()`。所以 `lib/transport.ts` 只有一条消费路径（`openStream` → 20ms `drainStream`），不含平台判断。后续要加 iOS，按 `utssdk/app-ios/index.uts` 实现同一套 interface、`platforms` 里把 iOS 的 `x` 去掉即可，`lib/` 不用改。

### 实测结果（两端各自独立跑）

| 端 | 取流实现 | 结果 | 证据 |
| --- | --- | --- | --- |
| app-android（emulator-5556） | `utssdk/app-android`（uni.request 分片） | **PASS=7 FAIL=0** | 文本流式 `耗时=1454ms`、分片累积到达；工具调用 / regenerate / stop / HTTP 500 / 错误后恢复 / 客户端工具闭环 全 PASS |
| H5（`http://localhost:5173/web/`，vite dev + 无头 Chrome） | `utssdk/web`（fetch + reader） | **PASS=7 FAIL=0** | 同上 7 项全过，文本流式 `耗时=1282ms`；服务端日志里能看到 `OPTIONS /api/chat` 预检 |
| 两端 | — | `resumeStream` 仍是 INFO | 只有 `reconnectToStream()` 不到的地方；要续传必须服务端提供按 chatId 重放的端点 |


第七项（客户端工具闭环）在两端都验证了「请求次数正好 2」：`onToolCall` → `addToolOutput` → `sendAutomaticallyWhen` 自动续发一条，不是死循环。

### 这一轮踩到的两个跨语言坑（都不是网络问题）

1. **UTS → JS 的回调只有第一次生效。**
   UTS 侧 `onChunkReceived` 触发了 12 次、logcat 里 `[NATIVE] chunk#1..#12` 全在，但 JS 侧只收到第 1 片，后面既无日志也无异常——回调被静默吞掉。所以最终**放弃了「UTS 主动推」**，改成 UTS 侧累积字符串、JS 侧每 20ms `drainStream(id)` 拉一次。JS → UTS 调用 + 返回字符串这个方向始终可靠。

2. **`Map<number, T>` 存句柄取不到。**
   `openStream` 存进去、`states.size=1`，但 `drainStream(id)` 里 `states.get(id)` 永远 null（日志 `found=false`）。原因是 JS 传来的整数被转成 Kotlin `Int`，而 UTS 内部 `seq` 是 `Double`，装箱类型不同 → 哈希不等。改成数组 `states[id-1]` 后 `found=true`，流立刻通了。

### 已知边界

- Android 端 UTS 没有 `TextDecoder`，UTF-8 增量解码是手写的（含跨分片的半截字符、surrogate pair）；`String.fromCharCode` 在 UTS 只接受单个码元，不能传数组。Web 端可直接用 `TextDecoder`。
- 只有 `POST`；iOS / 鸿蒙未适配（`uni-ai-sdk` 的 `platforms` 里标了 `x`）。
- `useObject` / `useCompletion` 仍不可用（它们内部直连 `fetch`，没有 transport 注入点）。
- UTS 插件里留了 `DEBUG` 常量，排查时改 `true` 会打响应头/分片日志。

---

## 一、第二轮实测结果（推荐方案）

`useChat({ transport })` + 自己实现的 `UniRequestChatTransport`（`uni.request` + `enableChunked` + `onChunkReceived` 自己拼 SSE）+ 垫 `web-streams-polyfill`。设备（`emulator-5556`）日志：

```
[TRANSPORT] 模式=chunked，hasOnChunkReceived=true
[TRANSPORT] chunk#1 @41669  chunk#2 @41670  chunk#3 @41671  chunk#4 @41742
[TRANSPORT] chunk#5 @41945  chunk#6 @42044  chunk#7 @42245  chunk#8 @42348 ...
[TRANSPORT] success status=200，分片数=14
=== 结果：PASS=8 FAIL=0 ===
```

| # | 能力 | 结果 | 关键证据 |
| --- | --- | --- | --- |
| 1 | 文本流式追加 | ✅ | `chunks=14 首片延迟=149ms 总耗时=1532ms`，文本 `片段1;…片段8;` 拼装正确；分片时间戳间隔 100–200ms，与服务端 150ms 推流间隔一致 → **真流式，不是整包返回** |
| 2 | 工具调用（服务端执行） | ✅ | `parts=[text(done), tool-getWeather(output-available) input={"city":"成都"} output={"city":"成都","temp":26}]` |
| 3 | `regenerate()` | ✅ | 消息数 `4->4` 不变、`trigger=regenerate-message`、文本被替换为 `重生成1;…` |
| 4 | `stop()` 中断 | ✅ | 中断前 `status=streaming`、已收 4 片；中断后 `status=ready`，部分文本保留 |
| 5 | HTTP 500 错误 | ✅ | `status=error`、`chat.error.message="HTTP 500"`、耗时 268ms |
| 6 | `clearError()` 后继续 | ✅ | error 归空、下次发送正常流式完成 |
| 7 | 多轮上下文 | ✅ | 本地 9 条 → 请求里 `messages` 10 条（含本次新用户消息），历史全量上行 |
| 8 | 客户端工具闭环 | ✅ | `onToolCall` 触发 → `addToolOutput` → `sendAutomaticallyWhen` 自动续发，**请求次数正好 2**，最终文本 `已收到工具结果：成都 30 度，晴。` |
| 9 | `resumeStream()` | ⚠️ 不报错但无实际续传 | 返回 `no-throw`、state 保持 `ready`——因为自写 transport 的 `reconnectToStream()` 只能返回 `null`（见下） |

### 为什么这条路能通

`@ai-sdk/vue` 的 `useChat` 只是 `ai` 包里 `AbstractChat` 的 Vue 包装：它自己**不做网络**，只做三件事——发请求（交给 `ChatTransport`）、读 `ReadableStream<UIMessageChunk>`、把 chunk 归并成 `messages` 的响应式状态。

所以只要满足两个条件，Vapor 侧的响应式（`shallowRef`/`computed`/`watch`）本来就没问题：

1. **运行时能构造 `ReadableStream`** → `web-streams-polyfill` 挂到 `globalThis` 即可（`ai` 的 `eventsource-parser` 在模块顶层 `extends TransformStream`，这是第一轮崩溃的真正原因）；
2. **有人把网络字节喂进这个 stream** → 自己写 transport。

`uni.request` 在 app 端支持 `enableChunked: true`，返回的 `RequestTask` 上有 `onChunkReceived`，回调给的是 `ArrayBuffer` 分片，实测就是服务端每次 `res.write` 的边界（首个请求 3 个 chunk 一次到齐，之后基本 1:1）。transport 里的活等于：

```
ArrayBuffer → TextDecoder(stream:true) → 按 \n\n 切 SSE 帧 → 取 data: 行 → JSON.parse → controller.enqueue(chunk)
```

`controller.enqueue` 出去的 `{type:'text-delta'|'tool-input-available'|'finish'|...}` 就是协议本体，`AbstractChat` 拿到后自己维护 part 状态机——所以工具调用、`step-start` 分段、状态流转这些**不需要你实现**。

### 结构性限制（自写 transport 换不来的能力）

1. **断流续传做不了**：`reconnectToStream({chatId})` 要求服务端提供"按 chatId 重放未完成流"的端点；`uni.request` 没有 `Last-Event-ID` 之类的重连通道，只能返回 `null`，于是 `resumeStream()` 是空转（不抛错、也不续传）。要用就得自己在服务端做快照 + 客户端重放。
2. **协议得自己造或自己转**：AI SDK 的 UI 流是 `UIMessageChunk`，而 DeepSeek/OpenAI 是 `chat.completion.chunk` 的 SSE。两条路：(a) 自有后端用 `streamText().toUIMessageStreamResponse()` 直出 UI 协议（最省事）；(b) 端上把 OpenAI delta 就地翻译成 `UIMessageChunk`（无后端时可行，我在 transport 里留了 `emitText` 这一层就是干这个的）。
3. **仍必须垫 `web-streams-polyfill`**：`import 'ai'` 会连带 `eventsource-parser`，它模块顶层就 `extends TransformStream`，不垫连加载都过不去。
4. **`enableChunked` 只是"按网络分片回调"**：如果中间有代理/网关缓冲（`X-Accel-Buffering`、gzip 整包），会退化成一次性到达。我的 transport 里保留了 `chunkCount===0` 时走整包解析的兜底分支。

### 另外两个注意点

- **`sendAutomaticallyWhen` 要用 `start-step`/`finish-step` 分段**：我用 `lastAssistantMessageIsCompleteWithToolCalls` 第一次跑出现**无限续发**，查实现（`ai/dist/ui-runtime-*.js:2663`）发现它按 `step-start` 切"最后一步"再判断工具是否都拿到结果。mock 服务端不推 `start-step` 时，工具 part 和后续文本落在同一步里，条件永远为真 → 死循环。补上 step 分片后请求次数正好 2。真实后端走 `streamText` 不会踩这个坑。
- **`10.0.2.2` 没通**：这台模拟器上 `10.0.2.2:8799` ping 得通但 TCP 没到（本机防火墙挡 node 监听），改用 `adb reverse tcp:8799 tcp:8799` + `http://127.0.0.1:8799` 才通。纯本机调试时 `adb reverse` 比 `10.0.2.2` 稳。

---

## 二、第一轮结论（保留：直连为什么不行）

| 阶段 | 现象 | 证据 |
| --- | --- | --- |
| 编译 | 通过。`ai`、`@ai-sdk/vue`、`zod` 等 33 个包全部打进 IIFE 包 | `项目 ai-sdk-vue-vapor-test 编译成功。ready in 9327ms.` |
| 加载 | 崩溃 `ReferenceError: TransformStream is not defined` | `node_modules/eventsource-parser/dist/stream.js:3` 模块顶层 `class ... extends TransformStream` |
| 调用 | 垫 streams 后 `useChat()` 正常，但发请求报 `(this.fetch ?? globalThis.fetch) is not a function` | `DefaultChatTransport` 依赖 `fetch` + `Response.body` |

蒸汽模式 app 端（V8）全局环境探测（`pages/index/index.uvue`）：

- 有：`TextEncoder`、`TextDecoder`、`eval`、`globalThis`、`uni`、`Promise/Symbol/Proxy/Reflect`、`setTimeout/setInterval`
- 没有：`fetch`、`Request/Response/Headers`、`ReadableStream/WritableStream/TransformStream`、`AbortController/AbortSignal`、`structuredClone`、`EventSource`、`XMLHttpRequest`、`WebSocket`、`URL/URLSearchParams`、`Blob/FormData`、`crypto`、`queueMicrotask`、`window/document/navigator`、`process/require`

即：V8 只跑 JS + 视图编译成字节码交给原生渲染，没有浏览器 BOM/Web 标准对象。**Vapor 的响应式不是障碍，障碍是宿主能力。**

---

## 三、三条路线的最终评价

1. **自写 ChatTransport（推荐，已实测）**：核心能力全覆盖（流式/工具/重生成/中断/错误/多轮/客户端工具闭环），代价是 `resumeStream` 不可用、协议要么自有后端直出、要么端上转译。仍必须垫 `web-streams-polyfill`。
2. **全量垫片**（`fetch` 包装 `uni.request` 造 `Response`）：可行但等于自己维护一层 Web API 兼容层，收益不大——因为真正的分片入口就是 `onChunkReceived`，绕去 `fetch` 反而多一层。
3. **换端**：uni-app x 的 **web 蒸汽模式**跑在浏览器里，`fetch`/`ReadableStream` 齐全，`@ai-sdk/vue` 可直接用；app 端只做壳。如果产品允许 WebView/H5，这是最省维护成本的选择。

---

## 四、复现步骤（当前环境实测可用）

```powershell
# 1. 起 mock 服务（任意终端）
node mock-server/sse-server.mjs            # 监听 0.0.0.0:8799

# 2. 只编译，不触发 launcher（这条命令在本机不会卡）
& "D:\Tools\HBuilderV\bin\hbuilderv.cmd" cli launch app-android `
  --project D:\project\uniapp-playground\ai-sdk-vue-vapor-test --compile true
# 产物：unpackage\dist\dev\app-android

# 3. 部署到基座（基座包 io.dcloud.uniappx，应用资源在内部存储，需 run-as）
adb -s emulator-5556 reverse tcp:8799 tcp:8799
adb -s emulator-5556 push unpackage\dist\dev\app-android /data/local/tmp/
adb -s emulator-5556 shell "run-as io.dcloud.uniappx sh -c 'rm -rf apps/__UNI__A1B2C3D/www; mkdir -p apps/__UNI__A1B2C3D; cp -r /data/local/tmp/app-android apps/__UNI__A1B2C3D/www'"

# 4. 启动并抓日志（应用日志 tag 是 JSConsole）
adb -s emulator-5556 logcat -c
adb -s emulator-5556 shell am start -n io.dcloud.uniappx/io.dcloud.uniappxv.UniAppActivity -e appid __UNI__A1B2C3D
adb -s emulator-5556 logcat -d | Select-String "E2E|TRANSPORT"

# 不依赖设备的根因复现
node probes/ai-import-probe.mjs A   # 缺 streams → import("ai") 直接抛
node probes/ai-import-probe.mjs B   # 垫 streams 缺 fetch → 发送报错
```

> 说明：`cli launch app-android`（不带 `--compile true`）在本机当前宿主态下会卡在 `setProjectPlayground`（`CapabilityDisabledError: launchJson`），所以走"只编译 + adb 部署"这条路。
> 测试用了第二台模拟器（AVD `Medium_Phone_API_37.0`，端口 5556，基座 APK 从 5554 导出后 `install`），避免抢占用户正在用的 `emulator-5554`。

## 五、文件

- `pages/chat/chat.uvue`：E2E 主场景页（9 个场景、PASS/FAIL 计数、页面实时展示）
- `utils/uni-chat-transport.ts`：`UniRequestChatTransport`（`uni.request` + `enableChunked` + SSE 分帧 + 中止 + 整包兜底）
- `utils/pre.ts` / `utils/streams.ts`：垫 `queueMicrotask`、`structuredClone`、`AbortController`、`ReadableStream/WritableStream/TransformStream`
- `mock-server/sse-server.mjs`：mock UI 消息流（default / slow / tool / clienttool / regenerate / 500 六个分支，带 `start-step`/`finish-step`，已加 CORS 供 H5 调用）
- `pages/index/index.uvue`：全局 API `typeof` 探针页（第一轮证据）
- `probes/ai-import-probe.mjs`：无设备根因复现脚本

第三轮新增（插件产物，单包）：

- `uni_modules/uni-ai-sdk/index.ts` + `lib/{polyfills,transport,sse,use-chat}.ts`：业务 API 层
- `uni_modules/uni-ai-sdk/utssdk/interface.uts` + `utssdk/app-android/index.uts` + `utssdk/web/index.uts`：UTS 能力层（Android 用 uni.request 分片、Web 用 fetch reader，各自解码 + 状态机）
- `uni_modules/uni-ai-sdk/{readme.md,changelog.md}`：用法、机制、跨语言坑、扩展其他端的步骤
- `pages/plugin/plugin.uvue`：插件版 E2E 页（当前首页，从 `@/uni_modules/uni-ai-sdk/index` 导入，8 个场景）
- H5 跑法：`hbuilderv.cmd cli launch web --project <本工程>`（保持进程），浏览器开 `http://localhost:5173/web/`；CI 里可用 `chrome --headless=new --enable-logging=stderr` 抓控制台断言


