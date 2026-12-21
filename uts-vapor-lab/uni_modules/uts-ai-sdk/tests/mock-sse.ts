/**
 * MockSseConnector —— 确定性回显 SSE 连接器（合约测试专用）
 *
 * 实现 SseConnector 接口（与 lucis-sse 同形状），纯 js 推流、无真实网络。
 * 帧协议 = OpenAI Chat Completions 流（与预设 transport 的内置解析对应）：
 * data = {"choices":[{"delta":{...}}]} / {"choices":[{..., "finish_reason":"stop"}]} / '[DONE]'。
 * 行为模拟 lucis-sse：普通帧走 onMessage；'[DONE]' 走 onTerminal + onComplete(terminal-message)；
 * 无 [DONE] 时以 onComplete(remote-end) 兜底收尾。
 */
import type { SseConnection, SseConnector, SseRequest, SseStreamHandlers, SseStreamMessage } from '../composables/transports/sse-connector'

export interface MockSseStartRecord {
    url: string
    headers: Record<string, string>
    body: string | null
}

export class MockSseConnector implements SseConnector {
    seq = 0
    /** 每次启动的请求记录（断言请求组装用） */
    requests: Array<MockSseStartRecord> = []
    abortedCount = 0
    /** 自定义帧脚本；提供时原样使用（不再生成回显脚本），元素可为 SseStreamMessage 或 data 字符串 */
    script: Array<SseStreamMessage | string> | null = null

    start(request: SseRequest, handlers: SseStreamHandlers): SseConnection {
        this.seq++
        const id = 'mock-sse-' + this.seq.toString()
        this.requests.push({ url: request.url, headers: request.headers, body: request.body })
        const connectorRef = this

        let frames: Array<SseStreamMessage>
        if (this.script != null) {
            frames = this.script.map((f) => {
                if (typeof f === 'string') {
                    return { data: f, event: '', id: '' }
                }
                return { data: f.data, event: f.event, id: f.id }
            })
        } else {
            frames = this.buildEchoScript()
        }

        let t = 20
        let aborted = false
        const emit = (frame: SseStreamMessage): void => {
            if (aborted) {
                return
            }
            if (frame.data === '[DONE]') {
                handlers.onTerminal(frame)
                handlers.onComplete({ reason: 'terminal-message', manuallyAborted: false, statusCode: 200 })
            } else {
                handlers.onMessage(frame)
            }
        }
        for (const frame of frames) {
            const f = frame
            setTimeout(() => emit(f), t)
            t += 5
        }
        // 脚本兜底：未含 [DONE] 时以 remote-end 收尾（transport 的 closed 标志会忽略重复收尾）
        setTimeout(() => {
            if (!aborted) {
                handlers.onComplete({ reason: 'remote-end', manuallyAborted: false, statusCode: 200 })
            }
        }, t + 5)

        return {
            abort: (): void => {
                aborted = true
                connectorRef.abortedCount++
                setTimeout(() => {
                    handlers.onComplete({ reason: 'abort', manuallyAborted: true, statusCode: 200 })
                }, 0)
            }
        }
    }

    /** 默认脚本：OpenAI 协议回显流（首个内容帧携带用户文本，finish_reason 收尾） */
    private buildEchoScript(): Array<SseStreamMessage> {
        const last = this.requests[this.requests.length - 1]
        let userText = ''
        try {
            const j = JSON.parse(last.body != null ? last.body : '')
            const msgs = Array.isArray(j.messages) ? j.messages : []
            const lastMsg = msgs[msgs.length - 1]
            userText = (lastMsg.parts || []).map((p: any) => p.text).join('')
        } catch {
            userText = ''
        }

        const reply = 'Mock 回复：已收到 "' + userText + '"，用于 uts-ai-sdk 合约测试验证。'
        const frames: Array<SseStreamMessage> = []
        for (let i = 0; i < reply.length; i += 4) {
            frames.push({ data: JSON.stringify({ choices: [{ index: 0, delta: { content: reply.slice(i, i + 4) } }] }), event: '', id: '' })
        }
        frames.push({ data: JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] }), event: '', id: '' })
        frames.push({ data: '[DONE]', event: '', id: '' })
        return frames
    }
}
