/**
 * LucisOpenAiChatTransport —— 预设 ChatTransport（官方接口）
 *
 * 命名规则：<sse层>-<上游协议>-chat-transport（见本包 AGENTS.md）
 * 本 transport = lucis-sse 层 + OpenAI Chat Completions 流协议（data =
 * {"choices":[{"delta":{...}}]}，'[DONE]' 哨兵，兼容 reasoning_content 扩展）。
 *
 * 职责（对齐官方 DefaultChatTransport 的行为边界）：
 * 1. 组装请求体：{ id: chatId, trigger, messageId?, messages } + options.body 顶层合并；
 * 2. 请求头：Content-Type / Accept + 自定义头（如 Authorization）经 connector 下发；
 * 3. 经 SseConnector（默认 lucis-sse）发起 SSE，把 OpenAI 流块解析为 UIMessageChunk
 *    （start / start-step / reasoning 系列 / text 系列 / finish 系列 / error）；
 * 4. 错误映射：SseStreamHandlers.onError → controller.error；
 *    onComplete 按原因收尾（remote-end/terminal-message/abort → close，其余 → error）。
 *
 * ⚠️ 协议解析在本 transport 内完成（官方标准做法，单份 js 实现）；
 * 不做 SseProtocolParser 之类的非官方抽象。其他上游协议 = 按命名规则新增 transport。
 */
import type { ReadableStream } from 'web-streams-polyfill'
import type { ChatTransport, UIMessageChunk, UIMessage } from 'ai'
import { connectStream } from '@/uni_modules/lucis-sse'
import type { SseConnector, SseRequest, SseStreamHandlers, SseStreamMessage } from './sse-connector'

/** 默认连接器：lucis-sse（@UTSJS.keepAlive 保证回调可多次触发） */
function createLucisSseConnector(): SseConnector {
    return {
        start(request: SseRequest, handlers: SseStreamHandlers) {
            const headerList: Array<{ name: string; value: string }> = []
            const names = Object.keys(request.headers)
            for (let i = 0; i < names.length; i++) {
                headerList.push({ name: names[i], value: request.headers[names[i]] })
            }
            const connection = connectStream({
                url: request.url,
                method: 'POST',
                protocol: 'sse',
                headerList: headerList,
                bodyText: request.body != null ? request.body : undefined,
                // 业务终止帧：OpenAI 风格 [DONE] 哨兵（命中后不再投递该消息）
                terminal: {
                    enabled: true,
                    dataEquals: ['[DONE]']
                },
                // POST 请求禁止自动重连（重复提交风险）
                reconnect: {
                    enabled: false
                },
                onMessage: (message: SseStreamMessage) => {
                    handlers.onMessage({ data: message.data, event: message.event, id: message.id })
                },
                onTerminal: (message: SseStreamMessage) => {
                    handlers.onTerminal({ data: message.data, event: message.event, id: message.id })
                },
                onError: (fail: { errMsg: string; errCode: number }) => {
                    handlers.onError({ message: fail.errMsg, code: fail.errCode as number })
                },
                onComplete: (event: { reason: string; manuallyAborted: boolean; statusCode: number }) => {
                    handlers.onComplete({ reason: event.reason, manuallyAborted: event.manuallyAborted, statusCode: event.statusCode })
                }
            })
            return {
                abort: (): void => {
                    connection.abort()
                }
            }
        }
    }
}

/**
 * OpenAI 流块 → UIMessageChunk 解析器（内置协议层，有状态，每轮请求 reset）
 *
 * 映射（首个内容帧补发 start/start-step，收尾帧补发部件收尾 + finish-step + finish）：
 *   delta.content            → text-start / text-delta / text-end
 *   delta.reasoning_content  → reasoning-start / reasoning-delta / reasoning-end（DeepSeek / GLM 扩展）
 *   {"error": {...}}         → error chunk（本轮后续帧忽略）
 *   finish_reason 非空 或 [DONE] → 部件收尾 + finish-step + finish，本轮后续帧忽略
 */
interface OpenAiChunkParser {
    reset(): void
    /** 一条 data 负载 → 0..n 个 UIMessageChunk（非 JSON 负载忽略） */
    parse(data: string): Array<UIMessageChunk>
}

function createOpenAiChunkParser(): OpenAiChunkParser {
    let started = false
    let textId: string | null = null
    let reasoningId: string | null = null
    let finished = false

    const closeOpenParts = (chunks: Array<UIMessageChunk>): void => {
        if (reasoningId != null) {
            chunks.push({ type: 'reasoning-end', id: reasoningId })
            reasoningId = null
        }
        if (textId != null) {
            chunks.push({ type: 'text-end', id: textId })
            textId = null
        }
    }

    return {
        reset(): void {
            started = false
            textId = null
            reasoningId = null
            finished = false
        },
        parse(data: string): Array<UIMessageChunk> {
            if (finished || data.length === 0) {
                return []
            }
            let obj: any
            try {
                obj = JSON.parse(data)
            } catch {
                // 非 JSON 负载忽略
                return []
            }
            if (obj == null) {
                return []
            }
            const chunks: Array<UIMessageChunk> = []

            // 错误帧：{"error": {"message": ...}}（OpenAI 流式错误形态）
            if (obj.error != null) {
                const msg = obj.error.message != null ? String(obj.error.message) : JSON.stringify(obj.error)
                finished = true
                return [{ type: 'error', errorText: msg }]
            }

            const choice = obj.choices?.[0]
            const delta = choice?.delta
            if (delta != null) {
                if (!started) {
                    started = true
                    chunks.push({ type: 'start', messageId: typeof obj.id === 'string' ? obj.id : undefined })
                    chunks.push({ type: 'start-step' })
                }
                const reasoning = delta.reasoning_content ?? delta.reasoning
                if (typeof reasoning === 'string' && reasoning.length > 0) {
                    if (reasoningId == null) {
                        reasoningId = 'reasoning-0'
                        chunks.push({ type: 'reasoning-start', id: reasoningId })
                    }
                    chunks.push({ type: 'reasoning-delta', id: reasoningId, delta: reasoning })
                }
                if (typeof delta.content === 'string' && delta.content.length > 0) {
                    if (textId == null) {
                        textId = 'text-0'
                        chunks.push({ type: 'text-start', id: textId })
                    }
                    chunks.push({ type: 'text-delta', id: textId, delta: delta.content })
                }
            }

            // finish_reason 非空 = 本轮生成结束：收尾部件 + finish-step + finish；本轮后续帧忽略
            const finishReason = choice?.finish_reason
            if (finishReason != null && finishReason !== '') {
                closeOpenParts(chunks)
                chunks.push({ type: 'finish-step' })
                chunks.push({ type: 'finish' })
                finished = true
            }
            return chunks
        }
    }
}

export interface LucisOpenAiChatTransportOptions {
    /** 服务端端点（OpenAI 兼容 /chat/completions 流式端点） */
    api: string
    /** 额外请求头（如 Authorization / 自定义模型网关头） */
    headers?: Record<string, string> | null
    /** 额外请求体字段（顶层合并到 { id, trigger, messageId?, messages } 之后；如 model / temperature / thinking） */
    body?: Record<string, any> | null
    /** SSE 连接器；缺省 = lucis-sse。替换 SSE 层时实现 SseConnector 注入 */
    connector?: SseConnector | null
}

export class LucisOpenAiChatTransport implements ChatTransport<UIMessage> {
    private options: LucisOpenAiChatTransportOptions
    private parser: OpenAiChunkParser = createOpenAiChunkParser()

    constructor(options: LucisOpenAiChatTransportOptions) {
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
        const connector = this.options.connector != null ? this.options.connector : createLucisSseConnector()
        // 有状态协议解析器在每轮开始时复位
        this.parser.reset()

        // 组装请求体（对齐官方 DefaultChatTransport：{ id, trigger, messageId?, messages } + 顶层扩展）
        const bodyObj: Record<string, any> = {
            id: chatId,
            trigger: trigger,
            messages: JSON.parse(JSON.stringify(messages))
        }
        if (messageId != null) {
            bodyObj.messageId = messageId
        }
        if (this.options.body != null) {
            const extra = this.options.body
            const keys = Object.keys(extra)
            for (let i = 0; i < keys.length; i++) {
                bodyObj[keys[i]] = extra[keys[i]]
            }
        }

        const requestHeaders: Record<string, string> = {
            'Content-Type': 'application/json',
            'Accept': 'text/event-stream'
        }
        if (this.options.headers != null) {
            const custom = this.options.headers
            const keys = Object.keys(custom)
            for (let i = 0; i < keys.length; i++) {
                requestHeaders[keys[i]] = custom[keys[i]]
            }
        }

        const request: SseRequest = {
            url: this.options.api,
            method: 'POST',
            headers: requestHeaders,
            body: JSON.stringify(bodyObj)
        }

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

                const connection = connector.start(request, {
                    onMessage: (message) => {
                        if (closed) {
                            return
                        }
                        // 防御：终止帧通常由 onTerminal 处理，这里再兜一次底
                        if (message.data === '[DONE]') {
                            return
                        }
                        const chunks = this.parser.parse(message.data)
                        for (let i = 0; i < chunks.length; i++) {
                            controller.enqueue(chunks[i])
                        }
                    },
                    onTerminal: (_message) => {
                        // 业务终止帧（[DONE]）：关闭输出流
                        finish(() => controller.close())
                    },
                    onError: (fail) => {
                        finish(() => controller.error(new Error(fail.message)))
                    },
                    onComplete: (event) => {
                        if (closed) {
                            return
                        }
                        if (event.reason === 'remote-end' || event.reason === 'abort' || event.reason === 'terminal-message') {
                            finish(() => controller.close())
                        } else {
                            finish(() => controller.error(new Error('stream error: ' + event.reason)))
                        }
                    }
                })

                const onAbort = (): void => {
                    finish(() => {
                        try {
                            controller.close()
                        } catch {
                            // 已关闭则忽略
                        }
                        connection.abort()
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
        // 暂不支持断线续传（lucis-sse 的 Last-Event-ID 能力留作后续增强）
        return null
    }
}

/** 创建预设 transport：lucis-sse + 内置 OpenAI Chat Completions 流协议 */
export function createLucisOpenAiChatTransport(options: LucisOpenAiChatTransportOptions): ChatTransport<UIMessage> {
    return new LucisOpenAiChatTransport(options)
}
