import type { ChatTransport, UIMessage, UIMessageChunk } from 'ai'

type SendOptions = {
	trigger: 'submit-message' | 'regenerate-message'
	chatId: string
	messageId: string | undefined
	messages: UIMessage[]
	abortSignal: AbortSignal | undefined
}

/**
 * 用 uni.request 自己实现 ChatTransport。
 * - 优先用 enableChunked + onChunkReceived 拿增量分片（真流式）
 * - 运行时不支持分片时，退回「整包返回后再切块」（假流式，但 UI 状态一致）
 */
export class UniRequestChatTransport implements ChatTransport<UIMessage> {
	api: string
	lastMode: string = 'unknown'
	chunkCount: number = 0
	reqCount: number = 0
	lastStatus: number = 0
	lastTrigger: string = ''
	lastMessagesCount: number = 0
	startAt: number = 0
	firstChunkAt: number = 0

	constructor(options: { api: string }) {
		this.api = options.api
	}

	async reconnectToStream(): Promise<ReadableStream<UIMessageChunk> | null> {
		return null
	}

	async sendMessages(options: SendOptions): Promise<ReadableStream<UIMessageChunk>> {
		const body = JSON.stringify({
			trigger: options.trigger,
			chatId: options.chatId,
			messageId: options.messageId,
			messages: options.messages
		})

		const self = this
		const signal: any = options.abortSignal
		this.reqCount = this.reqCount + 1
		this.lastTrigger = options.trigger
		this.lastMessagesCount = options.messages == null ? -1 : options.messages.length
		this.startAt = Date.now()
		this.firstChunkAt = 0

		return new ReadableStream<UIMessageChunk>({
			start(controller: any) {
				let buffer = ''
				let closed = false
				const decoder = new TextDecoder('utf-8')
				self.chunkCount = 0

				function emitText(text: string) {
					buffer += text
					let sep = buffer.indexOf('\n\n')
					while (sep >= 0) {
						const block = buffer.substring(0, sep)
						buffer = buffer.substring(sep + 2)
						const lines = block.split('\n')
						for (let i = 0; i < lines.length; i++) {
							const line = lines[i]
							if (line.indexOf('data:') !== 0) continue
							const payload = line.substring(5).trim()
							if (payload.length === 0 || payload === '[DONE]') continue
							try {
								controller.enqueue(JSON.parse(payload) as UIMessageChunk)
								self.chunkCount++
								if (self.chunkCount <= 12) {
									console.log('[TRANSPORT] chunk#' + self.chunkCount + ' @' + (Date.now() % 100000))
								}
							} catch (e) {
								console.log('[TRANSPORT] JSON 解析失败: ' + payload.substring(0, 80))
							}
						}
						sep = buffer.indexOf('\n\n')
					}
				}

				function finish() {
					if (closed) return
					closed = true
					try {
						controller.close()
					} catch (e) {}
				}

				let task: any = null
				try {
					task = uni.request({
						url: self.api,
						method: 'POST',
						header: {
							'Content-Type': 'application/json',
							Accept: 'text/event-stream'
						},
						data: body,
						enableChunked: true,
						responseType: 'text',
						timeout: 60000,
						success: (res: any) => {
							self.lastStatus = res.statusCode
							console.log('[TRANSPORT] success status=' + res.statusCode + '，分片数=' + self.chunkCount)
							if (self.chunkCount === 0) {
								// 没有走分片回调：整包解析
								self.lastMode = 'buffered'
								const raw: any = res.data
								emitText(typeof raw === 'string' ? raw : String(raw ?? ''))
							}
							if (res.statusCode >= 400) {
								closed = true
								try {
									controller.error(new Error('HTTP ' + res.statusCode))
								} catch (e) {}
								return
							}
							finish()
						},
						fail: (err: any) => {
							console.log('[TRANSPORT] fail: ' + JSON.stringify(err))
							closed = true
							try {
								controller.error(new Error('uni.request 失败: ' + JSON.stringify(err)))
							} catch (e) {}
						}
					})
				} catch (e: any) {
					closed = true
					console.log('[TRANSPORT] uni.request 抛错: ' + (e && e.message ? e.message : String(e)))
					try {
						controller.error(e)
					} catch (e2) {}
					return
				}

				const hasChunkApi = task != null && typeof task.onChunkReceived === 'function'
				if (hasChunkApi) {
					self.lastMode = 'chunked'
					task.onChunkReceived((r: any) => {
						if (self.firstChunkAt === 0) self.firstChunkAt = Date.now()
						const raw: any = r.data
						if (raw == null) return
						if (typeof raw === 'string') {
							emitText(raw)
						} else {
							const bytes = raw instanceof ArrayBuffer ? new Uint8Array(raw) : raw
							emitText(decoder.decode(bytes, { stream: true }))
						}
					})
				} else {
					self.lastMode = 'buffered'
				}
				console.log('[TRANSPORT] 模式=' + self.lastMode + '，hasOnChunkReceived=' + hasChunkApi)

				if (signal != null && typeof signal.addEventListener === 'function') {
					signal.addEventListener('abort', () => {
						console.log('[TRANSPORT] abort 触发，取消请求')
						if (task != null && typeof task.abort === 'function') {
							try {
								task.abort()
							} catch (e) {}
						}
						finish()
					})
				}
			}
		})
	}
}
