// 最早执行的垫片：只做最小全局补齐，不 import 任何模块
const g: any = globalThis as any

if (typeof g.queueMicrotask === 'undefined') {
	g.queueMicrotask = function (fn: any) {
		Promise.resolve().then(fn)
	}
}

if (typeof g.structuredClone === 'undefined') {
	g.structuredClone = function (v: any) {
		return JSON.parse(JSON.stringify(v))
	}
}

if (typeof g.AbortSignal === 'undefined') {
	// 极简 AbortSignal/AbortController 占位
	class MiniSignal {
		aborted: boolean = false
		reason: any = undefined
		listeners: any[] = []
		addEventListener(_t: string, fn: any) {
			this.listeners.push(fn)
		}
		removeEventListener(_t: string, fn: any) {
			const i = this.listeners.indexOf(fn)
			if (i >= 0) this.listeners.splice(i, 1)
		}
		throwIfAborted() {
			if (this.aborted) throw this.reason
		}
	}
	class MiniController {
		signal: any = new MiniSignal()
		abort(reason?: any) {
			this.signal.aborted = true
			this.signal.reason = reason
			const ls = this.signal.listeners.slice()
			for (let i = 0; i < ls.length; i++) {
				try {
					ls[i]({ type: 'abort' })
				} catch (e) {}
			}
		}
	}
	g.AbortSignal = MiniSignal
	g.AbortController = MiniController
}

console.log('[SHIM-PRE] done, queueMicrotask=' + (typeof g.queueMicrotask) + ', structuredClone=' + (typeof g.structuredClone) + ', AbortController=' + (typeof g.AbortController))

export {}
