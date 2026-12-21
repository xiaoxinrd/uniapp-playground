# AGENTS.md —— uts-ai-sdk-vue 公共契约与改动规则

**一句话：`useChat` 的使用方式完全严格固定；内部实现怎么演进都行，业务代码永远不用改。**

本文件是本插件最强约束。任何改动（AI 助手或人类）动手前先读本文件；改完按「验收清单」自查。

## 1. 冻结的公共契约（不可变，破坏 = 重大事故）

### 1.1 唯一入口与核心 API

```ts
// ★ 唯一页面入口，永远不变（不随内部实现变化）
import { useChat } from '@/uni_modules/uts-ai-sdk-vue/composables'

const chat = useChat({
    api: 'http://...',            // 必填，服务端端点
    id: undefined,                // 可选，会话 id
    headers: null,                // 可选，额外请求头
    body: null,                   // 可选，顶层合并到请求体
    protocol: null,               // 可选，SSE 协议解析器（缺省 = AI SDK v5 UI Message Stream）
    bridge: null,                 // 可选，传输桥注入（测试用）
    onError: null                 // 可选，错误回调 (message: string) => void
})
```

返回 `ChatController`，形状与语义冻结：

| 成员 | 冻结语义 |
|---|---|
| `chat` | `@ai-sdk/vue` 的 `Chat` 实例；`messages / status / error` 是**响应式 getter**，模板可直接绑定 |
| `sessionId` | 会话 id |
| `send(text: string)` | 去空白；空串 no-op；**忙时排队重试而非丢弃**（现有上限 15s），最终必定尝试发送 |
| `stop()` | 中断流式，**保留已接收内容**，回到 `ready` |
| `regenerate()` | 忙时 no-op；空闲时重新生成最后一条回复 |
| `clear()` | 清空会话消息 |

模板绑定方式冻结（蒸汽模式组合式 API，整体持有不解构）：

```html
<view v-for="msg in chat.chat.messages" :key="msg.id"> ... </view>
<!-- status: 'ready' | 'submitted' | 'streaming' | 'error' -->
```

### 1.2 其他公开导出（桶入口 `composables/index.ts`，同样冻结）

| 导出 | 性质 | 冻结语义 |
|---|---|---|
| `useChat` / `ChatController` / `UseChatOptions` | API | 见上 |
| `UniNativeChatTransport` | class | 构造参数 `{ api, headers?, body?, protocol?, bridge? }`，实现 @ai-sdk `ChatTransport<UIMessage>` |
| `UniTransportBridge` | 类型 | `{ start(api, headersJson, body, listener): string; stop(id): void; pollEvents(id): string }` |
| `uiMessageStreamProtocol` / `defaultIsDone` | 常量/函数 | 默认协议（UI Message Stream + `[DONE]` 哨兵），行为与 0.2.0 一致 |
| `createOpenAiCompatProtocol()` | 工厂 | OpenAI Chat Completions 兼容协议（含 reasoning_content） |
| `SseProtocolParser` / `SseStreamEvent` | 类型 | 协议注入契约，见 1.3 |
| `startChatStream` / `stopChatStream` | 函数 | 原生桥直通（低阶用途） |

### 1.3 协议注入契约（可自定义解析后端 SSE 的冻结接口）

```ts
interface SseProtocolParser {
    reset?(): void                                    // 每轮 sendMessages 开始时调用（有状态解析器复位）
    parse(ev: SseStreamEvent): UIMessageChunk[]        // 一帧 → 0..n chunk；isDone 命中的帧也会经过它
    isDone?(ev: SseStreamEvent): boolean              // 流逻辑结束信号；命中后 transport 关流并 bridge.stop
}                                                     // 缺省 isDone = data === '[DONE]'
interface SseStreamEvent { event: string; data: string; id?: string; retry?: number }
```

### 1.4 原生桥事件契约（`utssdk/` ↔ js 层，跨实现冻结）

```ts
{ type: 'payload', event: string, data: string, id?: string, retry?: number }  // 一条完整 SSE 事件帧（规范分帧）
{ type: 'done' }                                                                // 流正常结束
{ type: 'error', code: number, message: string }                                // ERR_NETWORK=9060001 / ERR_HTTP_STATUS=9060002
```

**桥入口参数铁律**：`startChatStream` / `UniTransportBridge.start` 的参数只允许可空原语（string/number/boolean/null）+ JSON 字符串，**禁止传对象**——H5 端 js→UTS 没有桥接层，普通对象原样透传（没有 UTSJSONObject 方法，调用 `getString` 即崩）；Android 桥接层会自动包装普通对象，所以 Android 正常而 H5 崩，极易漏测。结构化数据一律 JSON 字符串表达、UTS 侧 `JSON.parseObject` 还原（如 `headersJson`）。

**事件投递铁律：队列 + 拉取（0.3.1 起）**：桥数据**严禁逐帧推送回调 js**——实测 Android 端 UTS 运行时对 js 回调的异步多次调用在首次之后会静默失效（无异常无 ANR，进程空闲；Kotlin 侧 253 帧全部读完、js 只收到第 1 帧；mock 纯 js 回调不受影响）。事件一律写入内存队列，js 经 `pollEvents(streamId)` 同步拉取（JSON 字符串跨语言可靠），Kotlin 仅发极少量轻通知（type='notify'）加速首帧，通知丢失由 js 侧 40ms 轮询兜底。transport 已内置轮询，mock 测试桥可继续用推送通道（`pollEvents` 返回空数组即可）。

## 2. 平台无感承诺（冻结）

页面代码**零平台分支**。web 与 app-android 的差异全部封在 `utssdk/`（`index.uts` 内 `#ifdef` 分发）。
**`useChat` 不从插件根导出是架构约束不是疏忽**：插件根 = `utssdk/index.uts`，app-android 端编译为 Kotlin，无法携带 `@ai-sdk/vue` 等 npm js 依赖。任何"优化成根导出"的想法都会破坏 Android 编译，禁止。

## 3. 内部实现自由度（可随意变化，不需通知业务方）

- `utssdk/` 内部的网络实现、分帧器、线程模型、超时参数
- `sse-protocol.ts` 的默认协议内部实现、OpenAI 兼容协议的映射细节
- transport 内部的请求体组装、abort 处理、错误消息文案（错误码数值不变）
- npm 依赖升级（@ai-sdk/vue / ai）
- **新增** `UseChatOptions` 可选字段（默认行为必须等价于不传）

**变更即破坏的行为**：删除/改名 1.1–1.4 的任何成员、改变上表冻结语义、改变默认协议对标准 UI Message Stream 流的处理结果。

## 4. 改动验收清单（每次改动后全部执行）

1. **类型检查（含 ESM 安全）**：临时 tsconfig（`strict` + `verbatimModuleSyntax` + paths 映射，`@/uni_modules/uts-ai-sdk-vue` 指向桩）跑 tsc → 0 错误。
   - 铁律：interface/纯类型一律 `export type` / `import type`；**桶入口的 `export { X } from` 值语法重导出 interface 会让 H5 浏览器 ESM 直接 SyntaxError**
2. **单元测试**：`tests/native-transport.test.ts`（4 用例）+ `tests/sse-protocol.test.ts`（5 用例）在 Node + tsx 下 **9/9 通过**（原生桥用 stub）
3. **合约场景**：`tests/chat-scenarios.ts` 5 场景（发送/多轮/重新生成/停止/清空）经 `contract-harness.ts` 通过（页面 `pages/tests/plugin-tests` 执行）
4. **真实 LLM 测试（可选，平台实机验收）**：`tests/real-llm.test.ts`（3 用例：真桥单轮 / 真桥停止 / 错误路径）——bridge 不注入，走当前平台原生桥 + 真网络，页面第三按钮执行；前置：代理服务运行 + Android 端 adb reverse tcp:8787；请求经 body 透传 thinking disabled 以降低模拟器逐 chunk 压力
5. **UTS 改动额外规则**：`charCodeAt` 等可空返回值（`Number?`）先单独语句判空再做 `<` `>` `-` 运算（`==` 可直接用）；编译器每次只报第一个错，同类写法主动全量排查
6. **UTS 编译**：本机无 HBuilderX，UTS 侧改动只能做逻辑级验证（纯逻辑文件可复制为 .ts 在 Node 跑等价用例），最终由用户在 HBuilderX 编译确认
7. 破坏契约的变更：`changelog.md` 记 major 版本 + 迁移说明，且必须更新本文件 1.x 节
