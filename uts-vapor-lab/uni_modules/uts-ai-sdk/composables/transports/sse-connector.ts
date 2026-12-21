/**
 * SseConnector —— SSE 传输层的可替换抽象（新插件扩展点）
 *
 * 预设实现为 lucis-sse（@/uni_modules/lucis-sse，官方 @UTSJS.keepAlive 保证
 * js 回调可多次触发——该运行时问题曾导致 uts-ai-sdk-vue 0.3.0 流式停摆）。
 *
 * 替换 SSE 层的两种方式（均为官方标准扩展点，协议层无需重复实现）：
 * 1. 实现本接口，经 createLucisChatTransport({ connector }) 注入 —— 复用 UI Message Stream 协议逻辑；
 * 2. 完全自定义一个实现官方 ChatTransport 接口的 transport 传给 useChat。
 *
 * ⚠️ UTS 跨语言边界约束（教训沉淀）：connector 实现若涉及 UTS 插件，
 * 请求参数只允许可空原语 + JSON 字符串（headerList 形式），禁止动态对象直传。
 */

/** 一条完整 SSE 事件（SSE 分帧已完成，由 SSE 层产出） */
export interface SseStreamMessage {
    /** data 字段全文（多行以 \n 连接） */
    data: string
    /** SSE event 字段；非 SSE 协议为空字符串 */
    event: string
    /** SSE id 字段或最近一次有效事件 ID */
    id: string
}

/** 发起 SSE 请求的规范请求体 */
export interface SseRequest {
    url: string
    method: 'GET' | 'POST'
    headers: Record<string, string>
    /** 文本请求体；GET 为 null */
    body: string | null
}

/** SSE 事件回调集 */
export interface SseStreamHandlers {
    /** 解析出一条完整 SSE 事件时触发（可多次） */
    onMessage: (message: SseStreamMessage) => void
    /** 命中业务终止帧（如 data === '[DONE]'）时触发，早于 onComplete */
    onTerminal: (message: SseStreamMessage) => void
    /** 连接或请求失败时触发（重连关闭时仅此一次） */
    onError: (fail: { message: string; code: number }) => void
    /** 连接最终结束时触发一次（reason：remote-end / terminal-message / abort / error / timeout 等） */
    onComplete: (event: { reason: string; manuallyAborted: boolean; statusCode: number }) => void
}

/** 一条 SSE 连接的控制句柄 */
export interface SseConnection {
    /** 幂等取消连接 */
    abort(): void
}

/** SSE 连接器：SSE 层的唯一接入面（lucis-sse / 其他库 / 测试 mock 均实现此形状） */
export interface SseConnector {
    start(request: SseRequest, handlers: SseStreamHandlers): SseConnection
}
