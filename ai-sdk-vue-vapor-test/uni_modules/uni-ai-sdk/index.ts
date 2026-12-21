/**
 * uni-ai-sdk —— @ai-sdk/vue 的 uni-app 适配层（H5 + app-android）
 *
 * 对外 DX 与 @ai-sdk/vue 一致：
 *
 *   import { useChat, tool, jsonSchema } from '@/uni_modules/uni-ai-sdk'
 *   const chat = useChat({ api: '/api/chat', onError(e) {} })
 *   chat.sendMessage({ text: 'hello' })
 *
 * ⚠️ 求值顺序说明：本文件第一行必须是 polyfills 的副作用 import。
 * `ai` 依赖的 eventsource-parser 在模块顶层 `extends TransformStream`，
 * 先垫上才能在蒸汽模式 app 端加载成功。
 */
import './lib/polyfills'

export { useChat } from './lib/use-chat'
export { UniChatTransport, createUniChatTransport } from './lib/transport'
export type { UniChatTransportOptions, UniChatTransportStats } from './lib/transport'
export { SseParser } from './lib/sse'
export { installPolyfills, platformInfo } from './lib/polyfills'

/** 直接透出 @ai-sdk/vue 的 Chat 类（不用 useChat 的场景） */
export { Chat } from '@ai-sdk/vue'

/**
 * 常用工具函数转发自 ai：业务代码不需要再 `import 'ai'`，
 * 这样也不用关心「谁先加载」的顺序问题。
 */
export {
	tool,
	dynamicTool,
	jsonSchema,
	zodSchema,
	asSchema,
	generateId,
	getToolName,
	getToolOrDynamicToolName,
	isToolUIPart,
	isDynamicToolUIPart,
	isTextUIPart,
	isFileUIPart,
	lastAssistantMessageIsCompleteWithToolCalls,
	lastAssistantMessageIsCompleteWithApprovalResponses,
	readUIMessageStream,
	createUIMessageStream
} from 'ai'

/** 类型透传（与 @ai-sdk/vue / ai 同名同义） */
export type {
	ChatTransport,
	ChatStatus,
	ChatInit,
	UIMessage,
	UIMessageChunk,
	UIMessagePart,
	ToolUIPart,
	DynamicToolUIPart,
	TextUIPart,
	FileUIPart,
	PrepareSendMessagesRequest
} from 'ai'
export type { UseChatOptions, UseChatHelpers } from '@ai-sdk/vue'
