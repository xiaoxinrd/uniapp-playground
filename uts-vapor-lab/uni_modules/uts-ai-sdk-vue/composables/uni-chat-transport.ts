/**
 * UniNativeChatTransport —— 自定义 ChatTransport
 *
 * 把 @ai-sdk 的 Chat 类接到原生 UTS 传输桥上：
 * sendMessages() 组装请求体 → 原生桥流式回吐完整 SSE 事件帧 →
 * protocol 解析为 UIMessageChunk → 装配为 ReadableStream<UIMessageChunk>
 * （Chat 内部经 getReader/pipeThrough 消费）。
 *
 * 协议可注入：默认解析 AI SDK v5 UI Message Stream（uiMessageStreamProtocol），
 * 其他后端协议通过 options.protocol 注入 SseProtocolParser 实现（见 sse-protocol.ts）。
 *
 * bridge 可注入：生产用原生桥（@/uni_modules/uts-ai-sdk-vue），测试用 MockChatBridge。
 */
import './polyfill'
import type { ReadableStream } from 'web-streams-polyfill'
import type { ChatTransport, UIMessageChunk, UIMessage } from 'ai'
import { startChatStream, stopChatStream, pollBridgeEvents } from '@/uni_modules/uts-ai-sdk-vue'
import { uiMessageStreamProtocol, defaultIsDone } from './sse-protocol'
import type { SseProtocolParser, SseStreamEvent } from './sse-protocol'

/**
 * 原生桥接口形态（生产实现为原生插件，测试实现为 MockChatBridge）
 * ⚠️ start 参数只允许可空原语 + JSON 字符串：H5 端 js→UTS 无桥接层，
 * 对象参数会原样透传（丢失 UTSJSONObject 方法），见 utssdk/interface.uts。
 * 事件投递为「队列 + 拉取」：start/notify 仅作提示，数据一律经 pollEvents 同步拉取
 * （Android 端 js 回调异步多次调用会静默失效，拉取方式对其免疫，见 interface.uts）。
 */
export interface UniTransportBridge {
    start(api: string, headersJson: string | null, body: string, listener: (event: any) => void): string
    stop(streamId: string): void
    /** 拉取积压桥事件（JSON 字符串 '{"events":[...]}'，见 utssdk/interface.uts） */
    pollEvents(streamId: string): string
}

const realBridge: UniTransportBridge = {
    start(api: string, headersJson: string | null, body: string, listener: (event: any) => void): string {
        return startChatStream(api, headersJson, body, listener)
    },
    stop(streamId: string): void {
        stopChatStream(streamId)
    },
    pollEvents(streamId: string): string {
        return pollBridgeEvents(streamId)
    }
}

export interface UniNativeTransportOptions {
    /** 服务端端点（SSE 响应） */
    api: string
    /** 额外请求头 */
    headers?: Record<string, string> | null
    /** 额外请求体字段（顶层合并到 { id, trigger, messageId, messages } 之后） */
    body?: Record<string, any> | null
    /** SSE 协议解析器；缺省 = AI SDK v5 UI Message Stream（uiMessageStreamProtocol） */
    protocol?: SseProtocolParser | null
    /** 传输桥（默认原生桥；测试可注入 mock） */
    bridge?: UniTransportBridge | null
}

/** 原生桥 payload 事件 → 协议层输入（字段缺失/类型异常时兜底为规范默认值） */
function toSseStreamEvent(event: any): SseStreamEvent {
    return {
        event: typeof event.event === 'string' && event.event.length > 0 ? event.event : 'message',
        data: typeof event.data === 'string' ? event.data : '',
        id: typeof event.id === 'string' ? event.id : undefined,
        retry: typeof event.retry === 'number' ? event.retry : undefined
    }
}

export class UniNativeChatTransport implements ChatTransport<UIMessage> {
    private options: UniNativeTransportOptions

    constructor(options: UniNativeTransportOptions) {
        this.options = options
    }

    async sendMessages({
        chatId,
        messages,
        abortSignal,
        trigger,
        messageId
    }: {
        chatId: string
        messages: Array<UIMessage>
        abortSignal?: AbortSignal | undefined | null
        trigger: 'submit-message' | 'regenerate-message'
        messageId?: string | undefined
    }): Promise<ReadableStream<UIMessageChunk>> {
        const bridge = this.options.bridge != null ? this.options.bridge : realBridge
        const protocol = this.options.protocol != null ? this.options.protocol : uiMessageStreamProtocol
        const isDoneFn = protocol.isDone != null ? protocol.isDone : defaultIsDone
        // 有状态协议解析器（如 OpenAI 兼容协议）在每轮开始时复位
        if (protocol.reset != null) {
            protocol.reset()
        }

        // 组装请求体（对齐 DefaultChatTransport：{ id, trigger, messageId, messages } + 顶层扩展）
        const bodyObj: Record<string, any> = {
            id: chatId,
            trigger,
            messages: JSON.parse(JSON.stringify(messages))
        }
        if (messageId != null) {
            bodyObj.messageId = messageId
        }
        if (this.options.body != null) {
            const extra = this.options.body
            Object.keys(extra).forEach((k) => {
                bodyObj[k] = extra[k]
            })
        }
        const bodyStr = JSON.stringify(bodyObj)

        const bridgeOptionsHeaders = this.options.headers != null ? JSON.stringify(this.options.headers) : null

        // 必须用「全局」ReadableStream 构造：H5 是浏览器原生、Android 是 polyfill 注入。
        // 若直接用 ponyfill 类构造，会与 @ai-sdk 内部的原生 TransformStream.pipeThrough
        // 跨实例混用，抛 "member 'readable' that is not a ReadableStream"。
        const GlobalReadableStream = (globalThis as any).ReadableStream as {
            new (underlyingSource: any): ReadableStream<UIMessageChunk>
        }
        return new GlobalReadableStream({
            start: (controller: any) => {
                let closed = false
                const finish = (fn: () => void): void => {
                    if (closed) {
                        return
                    }
                    closed = true
                    fn()
                }

                let jsSeq = 0
                let chunkSeq = 0

                /** 处理一个桥事件（来自拉取或推送）；返回 true = 流已终结（done/error/isDone） */
                const handleEvent = (event: any): boolean => {
                    jsSeq++
                    const type = event.type
                    if (jsSeq <= 3 || jsSeq % 50 == 0) {
                        console.log('[uts-ai-sdk-vue] js ev#' + jsSeq + ' type=' + type + ' dataLen=' + (typeof event.data === 'string' ? event.data.length : -1))
                    }
                    if (type === 'notify') {
                        // 轻通知：仅提示来拉取，异步防重入
                        setTimeout(poll, 0)
                        return false
                    }
                    if (type === 'payload') {
                        const sseEvent = toSseStreamEvent(event)
                        // 协议解析（含 isDone 帧，供协议补发收尾 chunk）
                        const chunks = protocol.parse(sseEvent)
                        chunkSeq += chunks.length
                        for (let i = 0; i < chunks.length; i++) {
                            controller.enqueue(chunks[i])
                        }
                        if (isDoneFn(sseEvent)) {
                            // 流逻辑结束：关闭输出流并中断原生连接（服务端只发信号不断开的场景也能收尾）
                            finish(() => {
                                controller.close()
                                bridge.stop(streamId)
                            })
                            return true
                        }
                        return false
                    }
                    if (type === 'done') {
                        finish(() => controller.close())
                        return true
                    }
                    if (type === 'error') {
                        finish(() => controller.error(new Error(event.message ?? 'stream error')))
                        return true
                    }
                    return false
                }

                const streamId = bridge.start(this.options.api, bridgeOptionsHeaders, bodyStr, (event: any) => {
                    // 推送通道：生产桥只发轻通知（notify）；mock 桥直接推数据（兼容既有测试）
                    if (!closed) {
                        handleEvent(event)
                    }
                })

                // 拉取通道：40ms 兜底轮询，生产桥的数据全部经此通道（对 js 回调失效免疫）
                const poll = (): void => {
                    if (closed) {
                        return
                    }
                    let res = ''
                    try {
                        res = bridge.pollEvents(streamId)
                    } catch (e) {
                        // 拉取异常下一轮重试
                    }
                    if (res != null && res.length > 0) {
                        try {
                            const parsed = JSON.parse(res) as { events?: Array<any> }
                            const events = parsed != null ? parsed.events : null
                            if (events != null) {
                                for (let i = 0; i < events.length; i++) {
                                    if (handleEvent(events[i]) || closed) {
                                        break
                                    }
                                }
                            }
                        } catch (e) {
                            // 坏包忽略，下一轮重试
                        }
                    }
                    if (!closed) {
                        setTimeout(poll, 40)
                    }
                }
                setTimeout(poll, 0)

                const onAbort = (): void => {
                    finish(() => {
                        try {
                            controller.close()
                        } catch {
                            // 已关闭则忽略
                        }
                        bridge.stop(streamId)
                    })
                }
                if (abortSignal != null) {
                    if (abortSignal.aborted) {
                        onAbort()
                    } else {
                        abortSignal.addEventListener('abort', onAbort, { once: true })
                    }
                }
            }
        })
    }

    async reconnectToStream(_options: {
        chatId: string
    }): Promise<ReadableStream<UIMessageChunk> | null> {
        // v0.1 不支持断线重连
        return null
    }
}
