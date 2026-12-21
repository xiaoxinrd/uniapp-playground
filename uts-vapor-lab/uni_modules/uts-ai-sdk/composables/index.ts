/**
 * uts-ai-sdk 对外唯一入口 —— @ai-sdk/vue 官方行为对齐的 uni-app x 适配层
 *
 * 页面用法（与官方 @ai-sdk/vue 的 Chat 用法一致）：
 *   import { useChat } from '@/uni_modules/uts-ai-sdk/composables'
 *   const chat = useChat({ api: '...' })
 *   // chat.messages / chat.status / chat.error（响应式，模板直接绑定）
 *   // chat.sendMessage({ text }) / chat.regenerate() / chat.stop() / chat.messages = []
 *
 * 分层（自上而下，替换点均为官方标准）：
 *   useChat（官方 Chat 类） → ChatTransport（官方接口；预设 = lucis-openai-chat-transport：
 *   lucis-sse + OpenAI Chat Completions 流协议） → SseConnector（可替换 SSE 层；默认 lucis-sse，
 *   含 @UTSJS.keepAlive 回调保活）
 *
 * ⚠️ polyfill 必须先于 '@ai-sdk/vue' 求值——本文件第一个 import 即 polyfill，
 * 使用方应始终从本入口导入。
 */
import './polyfill'
export { useChat } from './useChat'
export type { UseChatOptions } from './useChat'
export { createLucisOpenAiChatTransport, LucisOpenAiChatTransport } from './transports/lucis-openai-chat-transport'
export type { LucisOpenAiChatTransportOptions } from './transports/lucis-openai-chat-transport'
export type { SseConnector, SseRequest, SseStreamHandlers, SseStreamMessage, SseConnection } from './transports/sse-connector'
export { Chat } from '@ai-sdk/vue'
export type { ChatTransport, ChatInit, UIMessage, UIMessageChunk } from 'ai'
