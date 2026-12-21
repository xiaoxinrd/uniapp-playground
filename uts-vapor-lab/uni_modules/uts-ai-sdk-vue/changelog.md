# 更新日志

## 0.3.1 / 2026-12-21

- **事件投递改为「队列 + 拉取」**（修复 Android 真桥流式停摆）：实测 UTS 运行时对 js 回调的异步多次调用在首次之后静默失效（Kotlin 读满 253 帧、js 仅收到第 1 帧、无异常无 ANR、进程空闲；mock 纯 js 回调不受影响）。新增同步导出 `pollBridgeEvents(streamId)`，事件帧写入内存队列（ConcurrentLinkedQueue）由 js 轮询拉取（40ms 兜底 + type='notify' 轻通知加速首帧），done/error 统一作为队列事件；跨语言调用次数从每帧一次降为批量拉取数次。`UniTransportBridge` 接口加 `pollEvents`，useChat 契约不变
- 新增拉取路径单测（pollBridge：数据只经 pollEvents 投递）

## 0.3.0 / 2026-12-21

- **桥入口参数改为可空原语**（低阶接口 breaking，useChat 契约不变）：`startChatStream(options: UTSJSONObject, listener)` → `startChatStream(api: string, headersJson: string | null, body: string, listener)`。根因：H5 端 js→UTS 无桥接层，普通对象原样透传导致 `options.getString is not a function`（Android 桥接层自动包装所以正常，此前 H5 测试全走 mock 桥未暴露）。结构化参数（headers）改经 JSON 字符串表达，铁律已写入 AGENTS.md 1.4
- `UniTransportBridge.start` 签名同步变更（测试用 mock 桥同步）
- 新增 `tests/real-llm.test.ts`（真桥 + 真网络，bridge 不注入）：真实桥单轮 / 流式中停止 / body.model 错误路径 3 用例，挂入 `pages/tests/plugin-tests` 第三按钮（前置：代理服务 + adb reverse；thinking 经 body 透传关闭以降低模拟器逐 chunk 压力）

## 0.2.0 / 2026-12-21

- **对外入口收敛**：新增 `composables/index.ts` 桶入口，页面统一 `import { useChat } from '@/uni_modules/uts-ai-sdk-vue/composables'`（旧路径 `/composables/useChat` 仍可用）；插件根仍只暴露原生桥（app-android 端 `utssdk/index.uts` 编译为 Kotlin，无法承载 @ai-sdk/vue 等 npm js 依赖，故 `useChat` 不从根导出）
- **SSE 协议解析可注入**：新增 `composables/sse-protocol.ts`——`SseProtocolParser`（`reset?` / `parse` / `isDone?`）契约；`useChat` / `UniNativeChatTransport` 增加 `protocol` 选项；缺省实现 `uiMessageStreamProtocol`（AI SDK v5 UI Message Stream，行为同 0.1.0）；内置 `createOpenAiCompatProtocol()`（OpenAI Chat Completions 兼容 + reasoning_content 扩展）作为自定义协议示例
- **SSE 分帧对齐 WHATWG 规范**（breaking）：`core/stream-parser.uts` 由「逐行抽 data」重写为规范级事件分帧——空行分界、多行 data 以 `\n` 连接、`event`/`id`/`retry` 完整透出、注释行忽略、BOM 处理；事件对象构造收敛至 `core/bridge-event.uts`（web / app-android 共用）
- **桥 payload 事件契约变更**（breaking）：`{ type: 'payload', payload }` → `{ type: 'payload', event, data, id?, retry? }`；`isDone` 命中后 transport 主动关流并 `bridge.stop`（适配服务端只发信号不断开的场景）
- 新增 `tests/sse-protocol.test.ts`（默认协议回归 / 桥事件字段透传 / 自定义协议 + isDone 收尾 / OpenAI 兼容协议单元 + useChat 管线集成），挂入 `pages/tests/plugin-tests`
- `pages/chat2` 改用桶入口
- **真实 LLM 验证**：服务端新增 OpenAI 兼容透传代理 `POST /api/llm/chat`（key 在 `.env` 的 `LLM_API_KEY`，git-ignored，模板见 `.env.example`；智谱 / DeepSeek / Moonshot 通用，上游参数经 `body` 透传）；新增演示页 `pages/chat3`。Node 端全功能矩阵 6/6 通过：真实 SSE 字节协议直验、全链路单轮（含 reasoning 部件）、多轮历史转发、流式中 stop、regenerate、错误路径（400 → onError）

## 0.1.0 / 2026-12-19

- 首版：@ai-sdk/vue 原包 + 自定义 ChatTransport 路线
- 原生传输桥（回调式）：web(fetch + ReadableStream) / app-android(HttpURLConnection + 后台线程 + 主线程派发)
- UniNativeChatTransport：原生桥事件 → ReadableStream<UIMessageChunk>（过滤 [DONE] 哨兵、abortSignal 联动 stop）
- Web 全局 polyfill：ReadableStream / WritableStream / TransformStream / AbortController / structuredClone / queueMicrotask
- tests/：MockChatBridge（确定性回显桥）+ transport 合约单元测试 + 共享场景适配器
