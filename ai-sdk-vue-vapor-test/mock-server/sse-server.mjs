// mock 服务：模拟 AI SDK 的 UI message stream（SSE）协议
// 启动：node mock-server/sse-server.mjs
// 设备访问：adb reverse tcp:8799 tcp:8799 后用 http://127.0.0.1:8799/api/chat
import http from 'node:http'

const PORT = 8799

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': '*',
  'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
}

function sse(res) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
    ...CORS,
  })
  res.flushHeaders()
  return {
    send(chunk) {
      res.write(`data: ${JSON.stringify(chunk)}\n\n`)
    },
    end() {
      res.write('data: [DONE]\n\n')
      res.end()
    },
  }
}

function readBody(req) {
  return new Promise(resolve => {
    let raw = ''
    req.on('data', c => (raw += c))
    req.on('end', () => resolve(raw))
  })
}

function lastUserText(messages) {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]
    if (m && m.role === 'user') {
      const parts = m.parts || []
      return parts
        .filter(p => p && p.type === 'text')
        .map(p => p.text)
        .join(' ')
    }
  }
  return ''
}

// 客户端是否已经回传了某个工具执行结果（tool part state = output-available）
function hasToolOutput(messages) {
  for (const m of messages) {
    const parts = (m && m.parts) || []
    for (const p of parts) {
      if (p && typeof p.type === 'string' && p.type.indexOf('tool') === 0 && p.state === 'output-available') {
        return p
      }
    }
  }
  return null
}

function streamText(s, deltas, interval) {
  const textId = 'txt-1'
  s.send({ type: 'start', messageId: 'msg-' + Date.now() })
  s.send({ type: 'start-step' })
  s.send({ type: 'text-start', id: textId })
  let i = 0
  return new Promise(resolve => {
    const timer = setInterval(() => {
      s.send({ type: 'text-delta', id: textId, delta: deltas[i] })
      i += 1
      if (i >= deltas.length) {
        clearInterval(timer)
        s.send({ type: 'text-end', id: textId })
        s.send({ type: 'finish-step' })
        s.send({ type: 'finish' })
        s.end()
        resolve()
      }
    }, interval)
  })
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`)
  console.log(`[${new Date().toISOString()}] ${req.method} ${url.pathname}`)

  if (req.method === 'OPTIONS') {
    res.writeHead(204, CORS)
    res.end()
    return
  }

  if (url.pathname === '/ping') {
    const body = JSON.stringify({ ok: true, ts: Date.now() })
    res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body), ...CORS })
    res.end(body)
    return
  }

  if (url.pathname === '/api/chat' && req.method === 'POST') {
    const raw = await readBody(req)
    let payload = {}
    try {
      payload = JSON.parse(raw)
    } catch {}
    const messages = Array.isArray(payload.messages) ? payload.messages : []
    const lastText = lastUserText(messages)
    const toolOut = hasToolOutput(messages)
    console.log(
      `    trigger=${payload.trigger} messages=${messages.length} toolOut=${toolOut ? toolOut.type : 'none'} 用户输入="${lastText}"`
    )

    // 分支 1：故意失败
    if (lastText.indexOf('error') >= 0) {
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8', ...CORS })
      res.end('mock server 故意失败')
      return
    }

    const s = sse(res)

    // 分支 2：regenerate —— 返回与首次不同的文本，用于验证"重新生成"真的换了内容
    if (payload.trigger === 'regenerate-message') {
      console.log('    -> 分支：regenerate')
      await streamText(s, ['重生成1;', '重生成2;', '重生成3;', '重生成4;'], 120)
      return
    }

    // 分支 3：客户端已经回传工具结果 —— 给出最终自然语言答复（工具闭环第二段）
    if (toolOut) {
      console.log('    -> 分支：工具结果回传后收尾')
      await streamText(s, ['已收到工具结果：', '成都 30 度，', '晴。'], 120)
      return
    }

    // 分支 4：客户端工具执行（只下发 tool-input-available，由客户端执行后回传）
    if (lastText.indexOf('clienttool') >= 0) {
      console.log('    -> 分支：clienttool（等客户端执行工具）')
      s.send({ type: 'start', messageId: 'msg-' + Date.now() })
      s.send({ type: 'start-step' })
      s.send({ type: 'text-start', id: 'txt-1' })
      s.send({ type: 'text-delta', id: 'txt-1', delta: '我查一下成都天气。' })
      s.send({ type: 'text-end', id: 'txt-1' })
      s.send({ type: 'finish-step' })
      s.send({ type: 'start-step' })
      s.send({ type: 'tool-input-start', toolCallId: 'call-c1', toolName: 'getWeather' })
      s.send({ type: 'tool-input-delta', toolCallId: 'call-c1', inputTextDelta: '{"city":"成都"}' })
      s.send({ type: 'tool-input-available', toolCallId: 'call-c1', toolName: 'getWeather', input: { city: '成都' } })
      s.send({ type: 'finish' })
      s.end()
      return
    }

    // 分支 5：服务端执行工具（providerExecuted，直接下发 tool-output-available）
    if (lastText.indexOf('tool') >= 0) {
      console.log('    -> 分支：tool（服务端执行）')
      s.send({ type: 'start', messageId: 'msg-' + Date.now() })
      s.send({ type: 'start-step' })
      s.send({ type: 'text-start', id: 'txt-1' })
      s.send({ type: 'text-delta', id: 'txt-1', delta: '我查一下成都的天气。' })
      s.send({ type: 'text-end', id: 'txt-1' })
      s.send({ type: 'finish-step' })
      s.send({ type: 'start-step' })
      s.send({ type: 'tool-input-start', toolCallId: 'call-1', toolName: 'getWeather' })
      s.send({ type: 'tool-input-delta', toolCallId: 'call-1', inputTextDelta: '{"city":' })
      s.send({ type: 'tool-input-delta', toolCallId: 'call-1', inputTextDelta: '"成都"}' })
      s.send({ type: 'tool-input-available', toolCallId: 'call-1', toolName: 'getWeather', input: { city: '成都' } })
      setTimeout(() => {
        s.send({ type: 'tool-output-available', toolCallId: 'call-1', output: { city: '成都', temp: 26 }, providerExecuted: true })
        s.send({ type: 'finish-step' })
        s.send({ type: 'finish' })
        s.end()
      }, 400)
      return
    }

    // 分支 6：慢速长流（用于中途 stop）
    if (lastText.indexOf('slow') >= 0) {
      console.log('    -> 分支：slow')
      const deltas = []
      for (let i = 1; i <= 30; i++) deltas.push(`片段${i};`)
      await streamText(s, deltas, 220)
      return
    }

    // 默认：8 片快速流
    console.log('    -> 分支：default')
    const deltas = []
    for (let i = 1; i <= 8; i++) deltas.push(`片段${i};`)
    await streamText(s, deltas, 150)
    return
  }

  res.writeHead(404, { 'Content-Type': 'text/plain' })
  res.end('not found')
})

server.listen(PORT, '0.0.0.0', () => {
  console.log(`mock AI server listening on http://0.0.0.0:${PORT}`)
})
