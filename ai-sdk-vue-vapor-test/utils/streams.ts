// 依赖 pre.ts 已先行执行
import { ReadableStream, WritableStream, TransformStream } from 'web-streams-polyfill'

const g: any = globalThis as any

if (typeof g.ReadableStream === 'undefined') {
	g.ReadableStream = ReadableStream
}
if (typeof g.WritableStream === 'undefined') {
	g.WritableStream = WritableStream
}
if (typeof g.TransformStream === 'undefined') {
	g.TransformStream = TransformStream
}

console.log('[SHIM-STREAMS] ReadableStream=' + (typeof g.ReadableStream) + ', TransformStream=' + (typeof g.TransformStream))

export {}
