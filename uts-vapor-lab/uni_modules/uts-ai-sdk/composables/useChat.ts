/**
 * useChat —— 官方 @ai-sdk/vue 的 Chat 类签名对齐
 *
 * 官方包（v2.0.x）未导出 useChat，官方公开面就是 Chat 类（reactive getter +
 * sendMessage({ text }) / regenerate() / stop() / messages=[]）。
 * 本封装仅做两件事，行为 100% 官方：
 * 1. 默认 transport 注入：未传 transport 时使用预设 createLucisOpenAiChatTransport
 *    （lucis-sse + OpenAI Chat Completions 流协议，等价官方 DefaultChatTransport 的地位）；
 * 2. 便捷字段：api / headers / body（映射进预设 transport；传了 transport 则忽略）。
 *
 * 页面用法（返回官方 Chat 实例，整体持有不解构）：
 *   import { useChat } from '@/uni_modules/uts-ai-sdk/composables'
 *   const chat = useChat({ api: '...' })
 *   // chat.messages / chat.status / chat.error 响应式绑定
 *   // chat.sendMessage({ text }) / chat.regenerate() / chat.stop() / chat.messages = []
 */
import './polyfill'
import { Chat } from '@ai-sdk/vue'
import type { ChatInit, ChatTransport, UIMessage } from 'ai'
import { createLucisOpenAiChatTransport } from './transports/lucis-openai-chat-transport'

export interface UseChatOptions extends ChatInit<UIMessage> {
    /** 服务端端点（OpenAI 兼容流式）；transport 未传时用于构造预设 transport */
    api?: string
    /** 额外请求头（transport 未传时生效） */
    headers?: Record<string, string> | null
    /** 额外请求体字段，顶层合并（transport 未传时生效） */
    body?: Record<string, any> | null
    /** 自定义 transport（官方 ChatTransport 接口）；传入时 api/headers/body 不生效 */
    transport?: ChatTransport<UIMessage>
}

export function useChat(options: UseChatOptions = {}): Chat<UIMessage> {
    let transport = options.transport
    if (transport == null) {
        transport = createLucisOpenAiChatTransport({
            api: options.api != null && options.api.length > 0 ? options.api : '/api/chat',
            headers: options.headers != null ? options.headers : null,
            body: options.body != null ? options.body : null
        })
    }
    const init = { ...options, transport: transport }
    return new Chat(init as any)
}
