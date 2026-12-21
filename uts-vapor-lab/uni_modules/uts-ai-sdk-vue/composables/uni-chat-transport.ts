/**
 * UniNativeChatTransport —— 自定义 ChatTransport
 *
 * 把 @ai-sdk 的 Chat 类接到原生 UTS 传输桥上：
 * sendMessages() 组装请求体 → 原生桥流式回吐 SSE 负载 → 装配为
 * ReadableStream<UIMessageChunk>（Chat 内部经 getReader/pipeThrough 消费）。
 *
 * bridge 可注入：生产用原生桥（@/uni_modules/uts-ai-sdk-vue），测试用 MockChatBridge。
 */
import './polyfill'
import type { ReadableStream } from 'web-streams-polyfill'
import type { ChatTransport, UIMessageChunk } from 'ai'
import { startChatStream, stopChatStream } from '@/uni_modules/uts-ai-sdk-vue'

/** 原生桥接口形态（生产实现为原生插件，测试实现为 MockChatBridge） */
export interface UniTransportBridge {
    start(options: any, listener: (event: any) => void): string
    stop(streamId: string): void
}

const realBridge: UniTransportBridge = {
    start(options: any, listener: (event: any) => void): string {
        return startChatStream(options, listener)
    },
    stop(streamId: string): void {
        stopChatStream(streamId)
    }
}

export interface UniNativeTransportOptions {
    /** 服务端端点，返回 AI SDK v5 UI Message Stream（SSE） */
    api: string
    /** 额外请求头 */
    headers?: Record<string, string> | null
    /** 额外请求体字段（顶层合并到 { id, trigger, messageId, messages } 之后） */
    body?: Record<string, any> | null
    /** 传输桥（默认原生桥；测试可注入 mock） */
    bridge?: UniTransportBridge | null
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

        const bridgeOptions: any = {
            api: this.options.api,
            headers: this.options.headers ?? null,
            body: bodyStr
        }

        // 必须用「全局」ReadableStream 构造：H5 是浏览器原生、Android 是 polyfill 注入。
        // 若直接用 ponyfill 类构造，会与 @ai-sdk 内部的原生 TransformStream.pipeThrough
        // 跨实例混用，抛 "member 'readable' that is not a ReadableStream"。
        const GlobalReadableStream = (globalThis as any).ReadableStream as {
            new (underlyingSource: any): ReadableStream<UIMessageChunk>
        }
        return new GlobalReadableStream({
            start: (controller) => {
                let closed = false
                const finish = (fn: () => void): void => {
                    if (closed) {
                        return
                    }
                    closed = true
                    fn()
                }

                const streamId = bridge.start(bridgeOptions, (event: any) => {
                    if (closed) {
                        return
                    }
                    const type = event.type
                    if (type === 'payload') {
                        const payload: string = event.payload
                        if (payload === '[DONE]') {
                            // SSE 结束哨兵不是 chunk，忽略（连接随后由服务端关闭，触发 done）
                            return
                        }
                        try {
                            controller.enqueue(JSON.parse(payload))
                        } catch {
                            // 非 JSON 负载忽略
                        }
                    } else if (type === 'done') {
                        finish(() => controller.close())
                    } else if (type === 'error') {
                        finish(() => controller.error(new Error(event.message ?? 'stream error')))
                    }
                })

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
