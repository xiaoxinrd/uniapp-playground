/**
 * SSE 协议解析层 —— 把原生桥回吐的「完整 SSE 事件帧」转换为 @ai-sdk 的 UIMessageChunk
 *
 * 原生桥（utssdk/）只做网络 + 规范级 SSE 分帧 + 中断，不理解任何业务协议；
 * 帧 → chunk 的语义转换在这里完成，且整层可替换（通过 useChat/transport 的 protocol 注入）。
 *
 * ⚠️ 有状态解析器请用工厂函数创建（如 createOpenAiCompatProtocol）并实现 reset()；
 * 同一个 transport 的多轮请求复用同一个 parser 实例，transport 会在每轮 sendMessages
 * 开始时调用 reset()（无状态实现如 uiMessageStreamProtocol 可不提供）。
 */
import type { UIMessageChunk } from 'ai'

/** 原生桥回吐的完整 SSE 事件帧（对应桥 payload 事件的字段，见 utssdk/interface.uts） */
export interface SseStreamEvent {
    /** SSE event 字段（规范默认 'message'） */
    event: string
    /** SSE data 字段（同事件多行 data 以 \n 连接） */
    data: string
    /** 事件自带 id 字段（未携带为 undefined） */
    id?: string
    /** 事件自带 retry 字段（毫秒，未携带为 undefined） */
    retry?: number
}

/**
 * SSE 协议解析器：一条 SSE 事件帧 → 0..n 个 UIMessageChunk
 */
export interface SseProtocolParser {
    /**
     * 新一轮请求（sendMessages）开始时由 transport 调用；
     * 有状态解析器在此复位内部状态，无状态实现可不提供。
     */
    reset?(): void
    /**
     * 解析一帧；返回要入队的 chunk（空数组 = 忽略该帧）。
     * isDone 命中的帧同样会经过本方法（可借此补发收尾 chunk，如 finish）。
     * 抛异常视为协议实现 bug，transport 不做兜底捕获。
     */
    parse(ev: SseStreamEvent): Array<UIMessageChunk>
    /**
     * 该帧是否标志流的「逻辑结束」。
     * 命中后 transport 会先入队 parse 的产物、再关闭输出流并中断原生连接
     * （适配服务端不主动断开连接、只发结束信号的场景）。
     * 缺省实现：data === '[DONE]'（OpenAI 风格哨兵）。
     */
    isDone?(ev: SseStreamEvent): boolean
}

/** transport 对 isDone 缺省时的内置哨兵判断 */
export function defaultIsDone(ev: SseStreamEvent): boolean {
    return ev.data === '[DONE]'
}

/** 默认协议：AI SDK v5 UI Message Stream（data = JSON chunk，'[DONE]' 哨兵，非 JSON 负载忽略） */
export const uiMessageStreamProtocol: SseProtocolParser = {
    parse(ev: SseStreamEvent): Array<UIMessageChunk> {
        if (ev.data.length === 0) {
            return []
        }
        try {
            return [JSON.parse(ev.data) as UIMessageChunk]
        } catch {
            // 非 JSON 负载忽略（0.1.0 起的既有行为）
            return []
        }
    }
}

/**
 * OpenAI Chat Completions 兼容协议（自定义协议解析示例）
 *
 * 适用：后端直接转发 OpenAI 风格流（data = {"choices":[{"delta":{...}}]}，'[DONE]' 哨兵），
 * 同时兼容常见推理扩展字段 reasoning_content（DeepSeek / OpenRouter 等）。
 *
 * 帧到 chunk 的映射（首个内容帧补发 start/start-step，收尾帧补发 text/reasoning 收尾 + finish-step + finish）：
 *   delta.content            → text-start / text-delta / text-end
 *   delta.reasoning_content  → reasoning-start / reasoning-delta / reasoning-end
 *   {"error": {...}}         → error chunk（本轮后续帧忽略）
 *   finish_reason 非空 或 [DONE] → 部件收尾 + finish-step + finish，本轮后续帧忽略
 * 状态复位：transport 在每轮 sendMessages 开始时调用 reset()。
 */
export function createOpenAiCompatProtocol(): SseProtocolParser {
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
        isDone(ev: SseStreamEvent): boolean {
            return ev.data === '[DONE]'
        },
        parse(ev: SseStreamEvent): Array<UIMessageChunk> {
            if (finished || ev.data.length === 0) {
                return []
            }
            let obj: any
            try {
                obj = JSON.parse(ev.data)
            } catch {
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
