/**
 * useChat —— @ai-sdk/vue（原包 Chat 类）+ UniNativeChatTransport 的薄封装
 *
 * ⚠️ polyfill 必须第一个 import（先于 '@ai-sdk/vue' 求值，见 polyfill.ts 头注释）。
 *
 * 页面用法（蒸汽模式组合式 API，注意 UTS 不支持解构，整体持有）：
 *   import { useChat } from '@/uni_modules/uts-ai-sdk-vue/composables/useChat'
 *   const chat = useChat({ api: '...' })
 *   // 模板绑定 chat.chat.messages / chat.chat.status，调用 chat.send(text)
 */
import './polyfill'
import { Chat } from '@ai-sdk/vue'
import type { UIMessage } from 'ai'
import { UniNativeChatTransport } from './uni-chat-transport'
import type { UniTransportBridge } from './uni-chat-transport'
import type { SseProtocolParser } from './sse-protocol'

export interface UseChatOptions {
    /** 服务端端点；传 'mock' 且配合注入 mock bridge 时可离线联调 */
    api: string
    /** 会话 id，留空自动生成 */
    id?: string
    /** 额外请求头 */
    headers?: Record<string, string> | null
    /** 额外请求体字段（顶层合并） */
    body?: Record<string, any> | null
    /** SSE 协议解析器；缺省 = AI SDK v5 UI Message Stream，其他后端协议在此注入（见 sse-protocol.ts） */
    protocol?: SseProtocolParser | null
    /** 传输桥注入（测试用）；不传使用原生桥 */
    bridge?: UniTransportBridge | null
    /** 错误回调 */
    onError?: ((message: string) => void) | null
}

export interface ChatController {
    /** @ai-sdk 的 Chat 实例（messages/status/error 均为响应式 getter，模板可直接绑定） */
    chat: Chat<UIMessage>
    sessionId: string
    send: (text: string) => void
    stop: () => void
    regenerate: () => void
    clear: () => void
}

export function useChat(options: UseChatOptions): ChatController {
    const transport = new UniNativeChatTransport({
        api: options.api,
        headers: options.headers != null ? options.headers : null,
        body: options.body != null ? options.body : null,
        protocol: options.protocol != null ? options.protocol : null,
        bridge: options.bridge != null ? options.bridge : null
    })

    const chat = new Chat({
        id: options.id != null && options.id.length > 0 ? options.id : undefined,
        transport,
        onError: (error: any) => {
            if (options.onError != null) {
                options.onError(error instanceof Error ? error.message : String(error))
            }
        }
    } as any)

    const busy = (): boolean => {
        return chat.status === 'submitted' || chat.status === 'streaming'
    }

    const controller: ChatController = {
        chat: chat,
        sessionId: options.id != null ? options.id : '',
        send: (text: string): void => {
            const t = text.trim()
            if (t.length === 0) {
                return
            }
            // fast 流式场景下 @ai-sdk 的 jobExecutor 排空可能滞后于 status=ready，
            // 这里改为排队重试而非静默丢弃（上限 15s）
            const startedAt = Date.now()
            const trySend = (): void => {
                if (!busy()) {
                    chat.sendMessage({ text: t })
                    return
                }
                if (Date.now() - startedAt > 15000) {
                    return
                }
                setTimeout(trySend, 100)
            }
            trySend()
        },
        stop: (): void => {
            chat.stop()
        },
        regenerate: (): void => {
            if (busy()) {
                return
            }
            chat.regenerate()
        },
        clear: (): void => {
            chat.messages = []
        }
    }
    return controller
}
