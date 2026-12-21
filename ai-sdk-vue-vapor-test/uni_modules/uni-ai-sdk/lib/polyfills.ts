/**
 * 运行时垫片（副作用模块）
 *
 * 必须在 `ai` / `@ai-sdk/vue` 之前求值：
 * `ai` 依赖 `eventsource-parser`，后者在**模块顶层**就 `class ... extends TransformStream`，
 * 蒸汽模式 app 端（V8 无 Web 平台对象）会直接 `ReferenceError: TransformStream is not defined`。
 *
 * 使用方只需要 `import { useChat } from '@/uni_modules/uni-ai-sdk'`，包内 index.ts 会先执行本文件。
 */
import { ReadableStream as PolyReadableStream, WritableStream as PolyWritableStream, TransformStream as PolyTransformStream } from 'web-streams-polyfill'

const g: any = typeof globalThis !== 'undefined' ? (globalThis as any) : ({} as any)

const FLAG = '__UNI_AI_SDK_POLYFILLED__'

function installMicrotask(): void {
	if (typeof g.queueMicrotask !== 'function') {
		g.queueMicrotask = function (fn: any) {
			Promise.resolve().then(fn)
		}
	}
}

function installStructuredClone(): void {
	if (typeof g.structuredClone !== 'function') {
		g.structuredClone = function (value: any) {
			try {
				return JSON.parse(JSON.stringify(value))
			} catch (e) {
				return value
			}
		}
	}
}

function installAbort(): void {
	if (typeof g.AbortSignal !== 'undefined' && typeof g.AbortController !== 'undefined') {
		return
	}

	class MiniSignal {
		aborted: boolean = false
		reason: any = undefined
		onabort: any = null
		_listeners: any[] = []

		addEventListener(_type: string, fn: any) {
			if (this._listeners.indexOf(fn) < 0) this._listeners.push(fn)
		}
		removeEventListener(_type: string, fn: any) {
			const i = this._listeners.indexOf(fn)
			if (i >= 0) this._listeners.splice(i, 1)
		}
		dispatchEvent(_evt: any) {
			return true
		}
		throwIfAborted() {
			if (this.aborted) throw this.reason ?? new Error('Aborted')
		}
		_emit() {
			const ls = this._listeners.slice()
			for (let i = 0; i < ls.length; i++) {
				try {
					ls[i]({ type: 'abort' })
				} catch (e) {
					// ignore
				}
			}
			if (typeof this.onabort === 'function') {
				try {
					this.onabort({ type: 'abort' })
				} catch (e) {
					// ignore
				}
			}
		}
	}

	class MiniController {
		signal: any = new MiniSignal()
		abort(reason?: any) {
			if (this.signal.aborted) return
			this.signal.aborted = true
			this.signal.reason = reason
			this.signal._emit()
		}
	}

	if (typeof g.AbortSignal === 'undefined') g.AbortSignal = MiniSignal
	if (typeof g.AbortController === 'undefined') g.AbortController = MiniController
}

function installStreams(): void {
	// 浏览器/H5 已有原生实现时不覆盖，避免拖慢原生流
	if (typeof g.ReadableStream === 'undefined') g.ReadableStream = PolyReadableStream
	if (typeof g.WritableStream === 'undefined') g.WritableStream = PolyWritableStream
	if (typeof g.TransformStream === 'undefined') g.TransformStream = PolyTransformStream
}

export function installPolyfills(): void {
	if (g[FLAG] === true) return
	g[FLAG] = true
	installMicrotask()
	installStructuredClone()
	installAbort()
	installStreams()
}

// 模块加载即安装（由 index.ts 保证先于 ai 求值）
installPolyfills()

export const platformInfo = {
	get hasFetch(): boolean {
		return typeof g.fetch === 'function'
	},
	get hasReadableStream(): boolean {
		return typeof g.ReadableStream !== 'undefined'
	},
	get hasTextDecoder(): boolean {
		return typeof g.TextDecoder !== 'undefined'
	},
	get hasAbortController(): boolean {
		return typeof g.AbortController !== 'undefined'
	}
}
