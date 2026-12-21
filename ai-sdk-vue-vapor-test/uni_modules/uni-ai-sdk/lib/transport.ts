/**
 * 用 uni-app 的能力实现 AI SDK 的 ChatTransport
 *
 * 契约（与 @ai-sdk 的 DefaultChatTransport 保持一致）：
 *   sendMessages(options) => Promise<ReadableStream<UIMessageChunk>>
 *   reconnectToStream(options) => Promise<ReadableStream|null>
 *
 * 网络能力统一来自插件自己的 uts 层（`@/uni_modules/uni-ai-sdk`），
 * 按平台分别实现：
 *  - utssdk/app-android/index.uts → uni.request(enableChunked)
 *  - utssdk/web/index.uts         → fetch + ReadableStream
 * 所以本文件不含任何平台分支。
 *
 * 为什么是「定时拉」而不是「UTS 回调推」：
 * app-android 上实测 UTS 把分片通过回调传给 JS，只有第一次能进 JS 函数体，
 * 后续分片 UTS 侧已触发但 JS 侧无任何调用、也无异常（被静默吞掉）。
 * 而 JS → UTS 调用 + 返回字符串这个方向始终可靠，于是 UTS 累积、JS 每 20ms 取一次。
 * 20ms 对 LLM 逐字流式无可感知影响（服务端 token 间隔通常 20~200ms）。
 */
import './polyfills'
import {
	openStream,
	closeStream,
	drainStream,
	streamStatusCode,
	streamHttpStatus,
	streamErrorText
} from '@/uni_modules/uni-ai-sdk'
import { SseParser } from './sse'

/** 拉取间隔（毫秒） */
const POLL_INTERVAL = 20

export type UniChatTransportOptions = {
	/** 服务端地址，默认 /api/chat */
	api?: string
	/** 额外请求头（对象或返回对象的函数） */
	headers?: any
	/** 附加到请求体里的字段（对象或函数），与 DefaultChatTransport 一致 */
	body?: any
	/** 请求超时（仅 app-android 生效），默认 60s */
	timeout?: number
	/** 自定义请求组装，签名与 DefaultChatTransport.prepareSendMessagesRequest 一致 */
	prepareSendMessagesRequest?: (options: any) => any
	/** 打印传输层日志 */
	debug?: boolean
}

export type UniChatTransportStats = {
	mode: 'native' | 'unknown'
	status: number
	chunkCount: number
	firstChunkDelay: number
}

function getReadableStreamCtor(): any {
	const g: any = globalThis as any
	const ctor = g.ReadableStream
	if (ctor == null) {
		throw new Error('[uni-ai-sdk] 缺少 ReadableStream，请先 import "@/uni_modules/uni-ai-sdk/index"（会自动装垫片）')
	}
	return ctor
}

export class UniChatTransport {
	api: string
	headers: any
	body: any
	timeout: number
	prepareSendMessagesRequest: ((options: any) => any) | null
	debug: boolean
	stats: UniChatTransportStats = { mode: 'unknown', status: 0, chunkCount: 0, firstChunkDelay: -1 }

	constructor(options: UniChatTransportOptions = {}) {
		this.api = options.api ?? '/api/chat'
		this.headers = options.headers
		this.body = options.body
		this.timeout = options.timeout ?? 60000
		this.prepareSendMessagesRequest = options.prepareSendMessagesRequest ?? null
		this.debug = options.debug === true
	}

	private log(msg: string) {
		if (this.debug) console.log('[uni-ai-sdk] ' + msg)
	}

	async reconnectToStream(_options: any): Promise<any | null> {
		// 断流续传要求服务端提供「按 chatId 重放未完成流」的端点，这里不提供
		return null
	}

	async sendMessages(options: any): Promise<any> {
		const startAt = Date.now()
		const resolvedHeaders = await resolveValue(this.headers)
		const resolvedBody = await resolveValue(this.body)

		const baseHeaders: any = normalizeHeaders(resolvedHeaders)
		const extra = normalizeHeaders(options.headers)
		for (const k in extra) baseHeaders[k] = extra[k]

		let api = this.api
		let headers = baseHeaders
		let body: any = {
			...resolvedBody,
			...normalizeBody(options.body),
			id: options.chatId,
			messages: options.messages,
			trigger: options.trigger,
			messageId: options.messageId
		}

		if (this.prepareSendMessagesRequest != null) {
			const prepared: any = await this.prepareSendMessagesRequest({
				api,
				id: options.chatId,
				messages: options.messages,
				body,
				headers,
				trigger: options.trigger,
				messageId: options.messageId,
				requestMetadata: options.metadata
			})
			if (prepared != null) {
				if (prepared.api != null) api = prepared.api
				if (prepared.headers != null) headers = normalizeHeaders(prepared.headers)
				if (prepared.body != null) body = prepared.body
			}
		}

		const payload = JSON.stringify(body)
		const reqHeaders: any = { 'content-type': 'application/json', accept: 'text/event-stream' }
		for (const k in headers) reqHeaders[k] = headers[k]

		this.stats = { mode: 'native', status: 0, chunkCount: 0, firstChunkDelay: -1 }

		const self = this
		const ReadableStreamCtor = getReadableStreamCtor()

		return new ReadableStreamCtor({
			start(controller: any) {
				const parser = new SseParser()
				let closed = false

				const emitPayload = (raw: string) => {
					let chunk: any = null
					try {
						chunk = JSON.parse(raw)
					} catch (e) {
						self.log('非法 JSON 分片，已跳过：' + raw.substring(0, 80))
						return
					}
					if (chunk == null) return
					self.stats.chunkCount++
					if (self.stats.firstChunkDelay < 0) self.stats.firstChunkDelay = Date.now() - startAt
					try {
						controller.enqueue(chunk)
					} catch (e) {
						// 流已关闭，忽略
					}
				}

				const feedText = (text: string) => {
					const list = parser.push(text)
					for (let i = 0; i < list.length; i++) emitPayload(list[i])
				}

				const finish = () => {
					if (closed) return
					closed = true
					const rest = parser.flush()
					for (let i = 0; i < rest.length; i++) emitPayload(rest[i])
					try {
						controller.close()
					} catch (e) {
						// ignore
					}
				}

				const fail = (message: string) => {
					if (closed) return
					closed = true
					try {
						controller.error(new Error(message))
					} catch (e) {
						// ignore
					}
				}

				const handleId = openStream({
					url: api,
					method: 'POST',
					header: reqHeaders,
					data: payload,
					timeout: self.timeout
				})
				self.log('流式请求已开启 handleId=' + handleId + ' url=' + api)

				const timer: any = setInterval(() => {
					if (closed) {
						clearInterval(timer)
						return
					}
					const text = drainStream(handleId)
					if (text.length > 0) feedText(text)

					const httpStatus = streamHttpStatus(handleId)
					if (httpStatus > 0 && self.stats.status === 0) self.stats.status = httpStatus

					const code = streamStatusCode(handleId)
					if (code === 0) return

					clearInterval(timer)
					// 收尾：把最后一小块文本取干净再关闭
					const tail = drainStream(handleId)
					if (tail.length > 0) feedText(tail)

					if (code === 1) {
						if (httpStatus >= 400) fail('HTTP ' + httpStatus)
						else finish()
					} else {
						const msg = streamErrorText(handleId)
						fail(msg.length > 0 ? msg : 'HTTP ' + httpStatus)
					}
				}, POLL_INTERVAL)

				const signal: any = options.abortSignal
				if (signal != null && typeof signal.addEventListener === 'function') {
					signal.addEventListener('abort', () => {
						self.log('abort 触发，中断流式请求')
						closeStream(handleId)
						finish()
					})
				}
			}
		})
	}
}

/** 兼容 `useChat({ api })` 的写法：内部自动建 transport */
export function createUniChatTransport(options: UniChatTransportOptions = {}): UniChatTransport {
	return new UniChatTransport(options)
}

async function resolveValue(value: any): Promise<any> {
	if (typeof value === 'function') return await value()
	return value
}

function normalizeHeaders(headers: any): any {
	const out: any = {}
	if (headers == null) return out
	if (Array.isArray(headers)) {
		for (let i = 0; i < headers.length; i++) {
			const pair = headers[i]
			if (pair != null && pair.length >= 2) out[pair[0]] = pair[1]
		}
		return out
	}
	if (typeof headers.forEach === 'function') {
		headers.forEach((v: any, k: any) => {
			out[k] = v
		})
		return out
	}
	for (const k in headers) out[k] = headers[k]
	return out
}

function normalizeBody(body: any): any {
	if (body == null) return {}
	return body
}
