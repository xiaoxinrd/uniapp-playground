/**
 * useChat 的 uni-app 包装
 *
 * 用法与 @ai-sdk/vue 完全一致，只有两种额外便利：
 *  1) 可以直接传 api（不传 transport），内部用 UniChatTransport 走 uni.request
 *  2) 传 transport 时原样透传（自己实现 ChatTransport 也行）
 */
import { useChat as useChatBase } from '@ai-sdk/vue'
import { UniChatTransport } from './transport'

const TRANSPORT_ONLY_KEYS = ['api', 'headers', 'body', 'timeout', 'prepareSendMessagesRequest', 'debug']

export function useChat(options?: any): any {
	const opts: any = options == null ? {} : options

	let transport = opts.transport
	if (transport == null) {
		if (opts.api == null) {
			throw new Error('[uni-ai-sdk] useChat 需要 options.api 或 options.transport')
		}
		transport = new UniChatTransport({
			api: opts.api,
			headers: opts.headers,
			body: opts.body,
			timeout: opts.timeout,
			prepareSendMessagesRequest: opts.prepareSendMessagesRequest,
			debug: opts.debug === true
		})
	}

	// 把只属于 transport 的字段摘掉，其余原样交给 @ai-sdk/vue
	const rest: any = {}
	for (const k in opts) {
		if (TRANSPORT_ONLY_KEYS.indexOf(k) >= 0) continue
		rest[k] = opts[k]
	}
	rest.transport = transport

	return useChatBase(rest)
}
