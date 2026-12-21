// 复现脚本：模拟「没有 Web 标准流 / fetch」的 JS 运行时（uni-app x 蒸汽模式的 app 端）
// 用法：
//   node probes/ai-import-probe.mjs A   # 缺 streams 时 import("ai") 会怎样
//   node probes/ai-import-probe.mjs B   # 垫上 streams、但缺 fetch 时，发请求会怎样
const stage = (process.argv[2] || 'A').toUpperCase()

const { TransformStream, ReadableStream, WritableStream } = await import('web-streams-polyfill')

if (stage === 'A') {
  delete globalThis.TransformStream
  delete globalThis.ReadableStream
  delete globalThis.WritableStream
  console.log('[A] 已删除 TransformStream/ReadableStream/WritableStream，开始 import("ai")')
  try {
    await import('ai')
    console.log('[A] import 成功')
  } catch (e) {
    console.log('[A] import 失败 ->', e && e.message ? e.message : String(e))
    console.log(String((e && e.stack) || '').split('\n').slice(0, 4).join('\n'))
  }
} else {
  globalThis.TransformStream = TransformStream
  globalThis.ReadableStream = ReadableStream
  globalThis.WritableStream = WritableStream
  delete globalThis.fetch

  const ai = await import('ai')
  console.log('[B] 垫上 streams 后 import("ai") 成功；DefaultChatTransport =', typeof ai.DefaultChatTransport)

  const t = new ai.DefaultChatTransport({ api: 'http://127.0.0.1:8799/x' })
  try {
    const s = await t.sendMessages({
      trigger: 'submit-message',
      chatId: 'c1',
      messageId: 'm1',
      messages: [],
      abortSignal: new AbortController().signal,
    })
    console.log('[B] 发送成功', s)
  } catch (e) {
    console.log('[B] 发送失败 ->', e && e.message ? e.message : String(e))
  }
}
