/**
 * 增量 SSE 解析器
 *
 * 输入：随便切多碎的文本（一个字节、半个事件、多个事件粘一起都行）
 * 输出：一个个 data 负载（仍然可能是 JSON 字符串，交给上层 parse）
 *
 * 只做协议分帧，不做业务解释——这样上层既能喂 AI SDK 的 UIMessageChunk，
 * 也能喂 OpenAI 的 chat.completion.chunk（自己转）。
 */
export class SseParser {
	private buffer: string = ''
	private readonly sep: string

	constructor() {
		this.sep = '\n\n'
	}

	/** 喂一段文本，返回本次可完整解析出的 data 负载列表 */
	push(text: string): string[] {
		this.buffer += text
		const out: string[] = []

		// 兼容 \r\n\r\n
		this.buffer = this.buffer.replace(/\r\n/g, '\n')

		let idx = this.buffer.indexOf(this.sep)
		while (idx >= 0) {
			const block = this.buffer.substring(0, idx)
			this.buffer = this.buffer.substring(idx + this.sep.length)
			const payload = this.extractData(block)
			if (payload != null) out.push(payload)
			idx = this.buffer.indexOf(this.sep)
		}
		return out
	}

	/** 流结束时的残留（没有以空行结尾的最后一帧） */
	flush(): string[] {
		const rest = this.buffer
		this.buffer = ''
		if (rest.trim().length === 0) return []
		const payload = this.extractData(rest)
		return payload == null ? [] : [payload]
	}

	private extractData(block: string): string | null {
		const lines = block.split('\n')
		const parts: string[] = []
		for (let i = 0; i < lines.length; i++) {
			const line = lines[i]
			if (line.indexOf('data:') !== 0) continue
			parts.push(line.substring(5).trim())
		}
		if (parts.length === 0) return null
		const joined = parts.join('\n')
		if (joined.length === 0) return null
		if (joined === '[DONE]') return null
		return joined
	}
}
