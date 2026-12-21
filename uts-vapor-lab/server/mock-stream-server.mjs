/**
 * AI SDK v5 UI Message Stream 测试服务器（零依赖，Node 18+）
 *
 * 用途：验证 uts-ai-sdk 插件在 Android 端的原生 SSE 网络链路。
 * 行为：POST /api/chat 收到 { id, trigger, messages } 后，以 SSE 分片推送一条
 * 回显消息（符合 UI Message Stream 协议：start / start-step / text 系列 / finish / [DONE]）。
 *
 * 另提供 LLM 透传代理（OpenAI 兼容协议，智谱 / DeepSeek / Moonshot 等通用）：POST /api/llm/chat
 *   AI SDK v5 UIMessage(parts) 请求 → 映射 messages → 合并 body 透传参数（model/temperature/thinking 等）→
 *   上游 OpenAI 兼容 chat/completions → SSE 原样透传流。
 *   key 从工程根 .env 读取（LLM_API_KEY，已 git-ignore，勿提交；.env.example 为模板）。
 *   上游参数优先级：请求 body 显式字段 > env 默认值（LLM_BASE_URL / LLM_MODEL）。
 *
 * 启动：node server/mock-stream-server.mjs
 * - 电脑本机：  http://127.0.0.1:8787/api/chat
 * - 模拟器内： http://10.0.2.2:8787/api/chat  （10.0.2.2 = Android 模拟器访问宿主机）
 */
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const PORT = 8787

// ---- .env 加载（零依赖；process.env 优先于文件）----
const LAB_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
function loadEnvFile() {
    const envPath = path.join(LAB_ROOT, '.env')
    if (!fs.existsSync(envPath)) {
        return {}
    }
    const out = {}
    for (const line of fs.readFileSync(envPath, 'utf-8').split(/\r?\n/)) {
        if (line.trim().startsWith('#')) {
            continue
        }
        const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/.exec(line)
        if (m) {
            out[m[1]] = m[2].replace(/^["']|["']$/g, '')
        }
    }
    return out
}
const ENV = { ...loadEnvFile(), ...process.env }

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

    // ============ LLM 代理（OpenAI 兼容 SSE 透传，智谱 / DeepSeek / Moonshot 等通用）============
    if (req.method === 'POST' && req.url === '/api/llm/chat') {
        if (!ENV.LLM_API_KEY) {
            res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' })
            res.end(JSON.stringify({ error: '未配置 LLM_API_KEY：请复制 .env.example 为 .env 填写后重启服务' }))
            return
        }
        let body = ''
        req.on('data', (c) => { body += c })
        req.on('end', async () => {
            // AI SDK v5 UIMessage（parts 结构）→ OpenAI messages（content 字符串）
            let upstreamMessages
            let extra = {}
            try {
                const j = JSON.parse(body)
                upstreamMessages = (Array.isArray(j.messages) ? j.messages : [])
                    .map((m) => ({
                        role: m.role,
                        // 只取 text 部件：reasoning 等部件不回传上游
                        content: (m.parts || []).filter((p) => p.type === 'text').map((p) => p.text).join('')
                    }))
                    .filter((m) => m.content.length > 0)
                // 透传 OpenAI 协议参数（model/temperature/max_tokens/thinking/top_p...），
                // 剔除 AI SDK 请求自身的保留字段
                const reserved = new Set(['id', 'trigger', 'messageId', 'messages'])
                for (const k of Object.keys(j)) {
                    if (!reserved.has(k)) {
                        extra[k] = j[k]
                    }
                }
            } catch {
                res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' })
                res.end(JSON.stringify({ error: '请求体不是合法 JSON' }))
                return
            }
            if (upstreamMessages.length === 0) {
                res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' })
                res.end(JSON.stringify({ error: 'messages 为空（无文本内容）' }))
                return
            }

            const model = extra.model != null ? extra.model : (ENV.LLM_MODEL || 'glm-4.6')
            const abortCtrl = new AbortController()
            // 客户端 stop() 断开连接 → 中断上游请求
            res.on('close', () => {
                if (!res.writableEnded) {
                    abortCtrl.abort()
                }
            })

            const baseUrl = ENV.LLM_BASE_URL || 'https://open.bigmodel.cn/api/paas/v4'
            const upstreamUrl = baseUrl.replace(/\/$/, '') + '/chat/completions'
            console.log(`[llm] 转发 ${upstreamMessages.length} 条消息 → ${model} (${baseUrl})`)
            let upstream
            try {
                upstream = await fetch(upstreamUrl, {
                    method: 'POST',
                    headers: {
                        'Authorization': `Bearer ${ENV.LLM_API_KEY}`,
                        'Content-Type': 'application/json',
                        'Accept': 'text/event-stream'
                    },
                    body: JSON.stringify({
                        stream: true,
                        ...extra,
                        model,
                        messages: upstreamMessages
                    }),
                    signal: abortCtrl.signal
                })
            } catch (e) {
                console.error('[llm] 上游连接失败:', e?.message ?? e)
                res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' })
                res.end(JSON.stringify({ error: '上游连接失败: ' + (e?.message ?? String(e)) }))
                return
            }

            // 非 200 原样转发状态码（桥接层按 HTTP 状态码判错）
            if (!upstream.ok) {
                const errText = await upstream.text().catch(() => '')
                console.error(`[llm] 上游错误 HTTP ${upstream.status}: ${errText.slice(0, 300)}`)
                res.writeHead(upstream.status, { 'Content-Type': 'application/json; charset=utf-8' })
                res.end(errText)
                return
            }

            res.writeHead(200, {
                'Content-Type': 'text/event-stream',
                'Cache-Control': 'no-cache',
                Connection: 'keep-alive',
                'Access-Control-Allow-Origin': '*'
            })
            try {
                // SSE 逐块透传（不解析不改写，协议语义由插件 js 层的 OpenAI 兼容解析器处理）
                for await (const chunk of upstream.body) {
                    res.write(chunk)
                }
                res.end()
                console.log('[llm] 流完成')
            } catch {
                if (!res.writableEnded) {
                    console.log('[llm] 流中断（客户端断开或上游异常）')
                    res.end()
                }
            }
        })
        return
    }

    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
    res.end('POST /api/chat 或 /api/llm/chat 即可对话')
})

server.listen(PORT, () => {
    console.log(`UI Message Stream 测试服务已启动:`)
    console.log(`  电脑本机:  http://127.0.0.1:${PORT}/api/chat`)
    console.log(`  模拟器内:  http://10.0.2.2:${PORT}/api/chat`)
    if (ENV.LLM_API_KEY) {
        console.log(`  LLM 代理:  http://127.0.0.1:${PORT}/api/llm/chat （默认模型 ${ENV.LLM_MODEL || 'glm-4.6'}）`)
    } else {
        console.log(`  LLM 代理:  未启用（缺少 uts-vapor-lab/.env 的 LLM_API_KEY，模板见 .env.example）`)
    }
})
