/**
 * AI SDK v5 UI Message Stream 测试服务器（零依赖，Node 18+）
 *
 * 用途：验证 uts-ai-sdk 插件在 Android 端的原生 SSE 网络链路。
 * 行为：POST /api/chat 收到 { id, trigger, messages } 后，以 SSE 分片推送一条
 * 回显消息（符合 UI Message Stream 协议：start / start-step / text 系列 / finish / [DONE]）。
 *
 * 启动：node server/mock-stream-server.mjs
 * - 电脑本机：  http://127.0.0.1:8787/api/chat
 * - 模拟器内： http://10.0.2.2:8787/api/chat  （10.0.2.2 = Android 模拟器访问宿主机）
 */
import http from 'node:http'

const PORT = 8787

const server = http.createServer((req, res) => {
    // CORS：供 H5 端调试使用
    res.setHeader('Access-Control-Allow-Origin', '*')
    res.setHeader('Access-Control-Allow-Headers', '*')
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS')

    if (req.method === 'OPTIONS') {
        res.writeHead(204)
        res.end()
        return
    }

    // 设备端连通性/流式能力探测端点：GET /sse-test 推 3 秒后结束
    if (req.method === 'GET' && req.url === '/sse-test') {
        res.writeHead(200, {
            'Content-Type': 'text/event-stream',
            'Cache-Control': 'no-cache',
            Connection: 'keep-alive',
            'Access-Control-Allow-Origin': '*'
        })
        let n = 0
        const t = setInterval(() => {
            n++
            res.write(`data: {"n":${n}}\n\n`)
            if (n >= 30) {
                clearInterval(t)
                res.write('data: [DONE]\n\n')
                res.end()
                console.log('[sse-test] 完成 30 帧推送')
            }
        }, 100)
        req.on('close', () => {
            clearInterval(t)
            console.log(`[sse-test] 客户端断开，已推送 ${n} 帧`)
        })
        return
    }

    if (req.method === 'POST' && req.url === '/api/chat') {
        let body = ''
        req.on('data', (c) => { body += c })
        req.on('end', () => {
            // 打印请求体：验证插件发送的 { id, trigger, messages } 序列化是否符合协议
            console.log('[请求体]', body)

            let userText = ''
            try {
                const j = JSON.parse(body)
                const msgs = Array.isArray(j.messages) ? j.messages : []
                const last = msgs[msgs.length - 1]
                userText = (last?.parts || []).map((p) => p.text).join('')
            } catch {
                // 解析失败则回显空文本
            }

            res.writeHead(200, {
                'Content-Type': 'text/event-stream',
                'Cache-Control': 'no-cache',
                Connection: 'keep-alive',
                'Access-Control-Allow-Origin': '*'
            })

            const t0 = Date.now()
            const elapsed = () => `${Date.now() - t0}ms`
            let sentCount = 0
            const send = (obj) => {
                const ok = res.write(`data: ${JSON.stringify(obj)}\n\n`)
                sentCount++
                if (!ok) console.log(`[${elapsed()}] 写入缓冲积压 #${sentCount}`)
            }
            const stamp = new Date().toISOString().slice(11, 19)
            const msgId = `srv-msg-${Date.now()}`
            const partId = `srv-part-${Date.now()}`
            const reply = `收到你的消息：“${userText}”。\n这是本地测试服务器（${stamp}）的真实 SSE 流式回复，逐片推送中，用于验证 Android 原生 HttpURLConnection 链路。`

            console.log(`[流开始] 推送 ${reply.length} 字符`)
            send({ type: 'start', messageId: msgId })
            send({ type: 'start-step' })
            send({ type: 'text-start', id: partId })

            let i = 0
            const timer = setInterval(() => {
                if (i >= reply.length) {
                    clearInterval(timer)
                    send({ type: 'text-end', id: partId })
                    send({ type: 'finish-step' })
                    send({ type: 'finish' })
                    res.write('data: [DONE]\n\n')
                    res.end()
                    console.log(`[完成] ${elapsed()} 内推送 ${sentCount} 个事件`)
                    return
                }
                send({ type: 'text-delta', id: partId, delta: reply.slice(i, i + 2) })
                i += 2
            }, 60)

            // 客户端 stop() 会断开连接，及时停止推送
            // 注意：必须监听 res 的 close（连接真正断开），req 的 close 在请求体读完时就会触发
            res.on('close', () => {
                clearInterval(timer)
                if (!res.writableEnded) {
                    console.log(`[中断] ${elapsed()} 时客户端断开，已推送 ${sentCount} 个事件`)
                }
            })
        })
        return
    }

    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
    res.end('POST /api/chat 即可对话')
})

server.listen(PORT, () => {
    console.log(`UI Message Stream 测试服务已启动:`)
    console.log(`  电脑本机:  http://127.0.0.1:${PORT}/api/chat`)
    console.log(`  模拟器内:  http://10.0.2.2:${PORT}/api/chat`)
})
