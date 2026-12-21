/**
 * Web 全局 polyfill（Android/鸿蒙蒸汽模式 js 引擎缺失浏览器全局时的兜底）
 *
 * ⚠️ 必须先于 `import 'ai'` / `import '@ai-sdk/vue'` 装载：
 * `ai` 包内部的 AsyncIterableStream 在类定义时即 extends ReadableStream，
 * processUIMessageStream 使用 TransformStream.pipeThrough，Chat 内部使用 AbortController。
 * ESM 静态 import 按声明顺序求值，因此本模块应作为使用方的第一个 import。
 */
import { ReadableStream, WritableStream, TransformStream } from 'web-streams-polyfill'

const g = globalThis as any

// ---- 最小 URL（js 引擎缺失 WHATWG URL 时的兜底）----
// ai 包仅在媒体附件路径用 new URL/instanceof URL/protocol 检查（data: URL），此实现足够。
// 注意：static import 会被提升，所以这里必须内联实现，不能用 url-polyfill 这类
// 「IIFE 探测 window/global」的包（提升后 shim 尚未执行，探测会失败）。
if (typeof g.URL === 'undefined') {
    class URLPoly {
        href: string
        protocol: string
        host: string
        hostname: string
        port: string
        pathname: string
        search: string
        hash: string
        origin: string

        constructor(url: string, _base?: string) {
            const m = /^([a-zA-Z][a-zA-Z0-9+.-]*):\/\/([^/?#]*)([^?#]*)(\?[^#]*)?(#.*)?/.exec(url)
            if (m == null) {
                throw new Error('Invalid URL: ' + url)
            }
            this.href = url
            this.protocol = m[1].toLowerCase() + ':'
            const hostPart = m[2]
            const at = hostPart.lastIndexOf('@')
            const hostNoAuth = at >= 0 ? hostPart.slice(at + 1) : hostPart
            const colon = hostNoAuth.lastIndexOf(':')
            this.hostname = colon >= 0 ? hostNoAuth.slice(0, colon) : hostNoAuth
            this.port = colon >= 0 ? hostNoAuth.slice(colon + 1) : ''
            this.host = colon >= 0 ? hostNoAuth : hostNoAuth
            this.pathname = m[3].length > 0 ? m[3] : '/'
            this.search = m[4] != null ? m[4] : ''
            this.hash = m[5] != null ? m[5] : ''
            this.origin = this.protocol + '//' + (this.host.length > 0 ? this.host : this.hostname)
        }

        toString(): string {
            return this.href
        }

        get searchParams(): any {
            return new Map<string, string>()
        }
    }
    g.URL = URLPoly
}

if (typeof g.ReadableStream === 'undefined') {
    g.ReadableStream = ReadableStream
}
if (typeof g.WritableStream === 'undefined') {
    g.WritableStream = WritableStream
}
if (typeof g.TransformStream === 'undefined') {
    g.TransformStream = TransformStream
}
if (typeof g.queueMicrotask === 'undefined') {
    g.queueMicrotask = (fn: (...args: any[]) => void) => {
        Promise.resolve().then(fn)
    }
}
if (typeof g.structuredClone === 'undefined') {
    // ai 包在 regenerate 等路径使用 structuredClone；会话消息均为 JSON 安全结构，JSON 兜底足够
    g.structuredClone = (value: any) => JSON.parse(JSON.stringify(value))
}

// ---- 最小 AbortController / AbortSignal（不依赖 EventTarget）----
class AbortSignalPoly {
    aborted = false
    reason: any = undefined
    onabort: any = null
    private listeners: Array<{ cb: (e: any) => void; once: boolean }> = []

    addEventListener(type: string, cb: (e: any) => void, options?: any): void {
        if (type !== 'abort') {
            return
        }
        const once = !!(options && options.once)
        if (this.aborted) {
            if (!once) {
                cb({ type: 'abort', target: this })
            }
            return
        }
        this.listeners.push({ cb, once })
    }

    removeEventListener(type: string, cb: (e: any) => void): void {
        if (type !== 'abort') {
            return
        }
        this.listeners = this.listeners.filter((l) => l.cb !== cb)
    }

    throwIfAborted(): void {
        if (this.aborted) {
            throw this.reason != null ? this.reason : new Error('This operation was aborted')
        }
    }

    fireAbort(): void {
        const snapshot = this.listeners.slice()
        this.listeners = []
        const event = { type: 'abort', target: this }
        for (const l of snapshot) {
            l.cb(event)
        }
        if (this.onabort != null) {
            this.onabort(event)
        }
    }
}

if (typeof g.AbortController === 'undefined' || typeof g.AbortSignal === 'undefined') {
    class AbortControllerPoly {
        signal: AbortSignalPoly = new AbortSignalPoly()

        abort(reason?: any): void {
            if (this.signal.aborted) {
                return
            }
            this.signal.aborted = true
            this.signal.reason = reason != null ? reason : new Error('This operation was aborted')
            this.signal.fireAbort()
        }
    }
    g.AbortController = AbortControllerPoly
    g.AbortSignal = AbortSignalPoly
}

export {}
