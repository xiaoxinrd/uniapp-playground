/**
 * uts-ai-sdk-vue 对外唯一入口（js 引擎层，蒸汽模式双端通用）
 *
 * 页面用法：
 *   import { useChat } from '@/uni_modules/uts-ai-sdk-vue/composables'
 *   const chat = useChat({ api: '...' })
 *
 * 平台适配（无感）：useChat → UniNativeChatTransport → 原生桥（插件根
 * '@/uni_modules/uts-ai-sdk-vue' = utssdk/index.uts，内部 #ifdef 分发）：
 *   web → utssdk/web（fetch）、app-android → utssdk/app-android（HttpURLConnection）。
 * 页面代码零平台分支。
 *
 * ⚠️ useChat 为何不从插件根导出：utssdk/index.uts 在 app-android 端编译为 Kotlin，
 * 无法编译 @ai-sdk/vue 等 npm js 依赖；故 js 层 API 统一从本入口导出，
 * 插件根本身仅暴露原生桥（startChatStream / stopChatStream）。
 *
 * ⚠️ 本文件不 import './polyfill'——polyfill 必须先于 '@ai-sdk/vue' 求值，
 * 由 useChat / UniNativeChatTransport 使用方在自己的第一个 import 里装载。
 */
export { useChat } from './useChat'
export type { UseChatOptions, ChatController } from './useChat'
export { UniNativeChatTransport } from './uni-chat-transport'
export type { UniTransportBridge, UniNativeTransportOptions } from './uni-chat-transport'
export { uiMessageStreamProtocol, defaultIsDone, createOpenAiCompatProtocol } from './sse-protocol'
export type { SseProtocolParser, SseStreamEvent } from './sse-protocol'
export { startChatStream, stopChatStream } from '@/uni_modules/uts-ai-sdk-vue'
