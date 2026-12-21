/**
 * LucisOpenAiChatTransport 合约单元测试（mock connector，不依赖真实网络）
 *
 * 覆盖：OpenAI 流协议解析（start / reasoning 系列 / text 系列 / finish 序列 + reasoning_content）、
 * [DONE] 终止、请求组装、错误映射、abort 联动、非 JSON 负载忽略、remote-end 收尾、
 * reconnectToStream。
 *
 * 由测试运行页（pages/tests/plugin-tests.uvue）调用执行并展示结果。
 */
import { createLucisOpenAiChatTransport } from '../composables/transports/lucis-openai-chat-transport'
import type { LucisOpenAiChatTransportOptions } from '../composables/transports/lucis-openai-chat-transport'
import { MockSseConnector } from './mock-sse'

export interface UnitTestResult {
    name: string
    pass: boolean
    message: string
}

function makeTransport(connector: MockSseConnector, extra?: Partial<LucisOpenAiChatTransportOptions>): {
    transport: ReturnType<typeof createLucisOpenAiChatTransport>
    connector: MockSseConnector
} {
    const options: LucisOpenAiChatTransportOptions = { api: 'mock://chat', connector: connector }
    if (extra != null) {
        if (extra.headers != null) {
            options.headers = extra.headers
        }
        if (extra.body != null) {
            options.body = extra.body
        }
    }
    return { transport: createLucisOpenAiChatTransport(options), connector: connector }
}

async function collectStream(transport: ReturnType<typeof createLucisOpenAiChatTransport>): Promise<CollectResult> {
    const stream = await transport.sendMessages({
        chatId: 'unit-c1',
        trigger: 'submit-message',
        messages: [{ id: 'u1', role: 'user', parts: [{ type: 'text', text: 'hi' }] } as any]
    } as any)
    const reader = stream.getReader()
    const result: CollectResult = { types: [], textDelta: '', error: null }
    let partId = ''
    while (true) {
        const r = await reader.read()
        if (r.done) {
            break
        }
        const chunk: any = r.value
        result.types.push(chunk.type)
        if (chunk.type === 'text-start') {
            partId = chunk.id
        } else if (chunk.type === 'text-delta' && chunk.id === partId) {
            result.textDelta += chunk.delta
        }
    }
    return result
}

interface CollectResult {
    types: Array<string>
    textDelta: string
    error: string | null
}

export async function runTransportUnitTests(): Promise<Array<UnitTestResult>> {
    const results: Array<UnitTestResult> = []
    const test = async (name: string, fn: () => Promise<void>): Promise<void> => {
        console.log('[sdk-test] START ' + name)
        try {
            await fn()
            results.push({ name, pass: true, message: '' })
            console.log('[sdk-test] PASS ' + name)
        } catch (e: any) {
            results.push({ name, pass: false, message: e?.message != null ? e.message : String(e) })
            console.log('[sdk-test] FAIL ' + name + ' :: ' + (e?.message != null ? e.message : String(e)))
        }
    }

    await test('OpenAI 协议解析：chunk 按序到达 + 文本聚合 + finish 收尾', async () => {
        const { transport } = makeTransport(new MockSseConnector())
        const r = await collectStream(transport)
        const expectHead = ['start', 'start-step', 'text-start']
        for (let i = 0; i < expectHead.length; i++) {
            if (r.types[i] !== expectHead[i]) {
                throw new Error(`第 ${i} 个 chunk 应为 ${expectHead[i]}，实际 ${r.types[i] != null ? r.types[i] : 'undefined'}`)
            }
        }
        if (r.types.indexOf('finish') === -1) {
            throw new Error('缺少 finish 事件（finish_reason 帧应收尾）')
        }
        if (r.types.indexOf('done') !== -1) {
            throw new Error('[DONE] 哨兵不应成为 chunk')
        }
        if (r.textDelta.indexOf('hi') === -1) {
            throw new Error(`回显文本未包含用户消息：${r.textDelta}`)
        }
    })

    await test('reasoning_content → reasoning 部件（thinking 模型）', async () => {
        const connector = new MockSseConnector()
        connector.script = [
            '{"id":"c-1","choices":[{"index":0,"delta":{"role":"assistant","reasoning_content":"收到"}}]}',
            '{"choices":[{"index":0,"delta":{"reasoning_content":"，开始思考"}}]}',
            '{"choices":[{"index":0,"delta":{"content":"你好"}}]}',
            '{"choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}',
            '[DONE]'
        ]
        const { transport } = makeTransport(connector)
        const r = await collectStream(transport)
        const expectHead = ['start', 'start-step', 'reasoning-start', 'reasoning-delta', 'reasoning-delta', 'text-start', 'text-delta']
        for (let i = 0; i < expectHead.length; i++) {
            if (r.types[i] !== expectHead[i]) {
                throw new Error(`第 ${i} 个 chunk 应为 ${expectHead[i]}，实际 ${r.types[i] != null ? r.types[i] : 'undefined'}`)
            }
        }
        const tail = r.types.slice(-3).join(',')
        if (tail !== 'text-end,finish-step,finish') {
            throw new Error('收尾序列不符：' + tail)
        }
        if (r.textDelta !== '你好') {
            throw new Error('文本聚合不符：' + r.textDelta)
        }
    })

    await test('请求组装：body 对齐官方 + headers 合并', async () => {
        const connector = new MockSseConnector()
        const { transport } = makeTransport(connector, {
            headers: { Authorization: 'Bearer test-x' },
            body: { model: 'glm-4.6' }
        })
        await collectStream(transport)
        if (connector.requests.length !== 1) {
            throw new Error('应有 1 次请求记录')
        }
        const req = connector.requests[0]
        const reqBody = req.body != null ? req.body : ''
        if (req.headers['Content-Type'] !== 'application/json' || req.headers['Authorization'] !== 'Bearer test-x') {
            throw new Error('请求头缺失或未合并：' + JSON.stringify(req.headers))
        }
        const j = JSON.parse(reqBody)
        if (j.id !== 'unit-c1' || j.trigger !== 'submit-message') {
            throw new Error('请求体 id/trigger 不符：' + reqBody.slice(0, 120))
        }
        if (!Array.isArray(j.messages) || j.messages[0].parts[0].text !== 'hi') {
            throw new Error('请求体 messages 不符')
        }
        if (j.model !== 'glm-4.6') {
            throw new Error('body 顶层合并缺失：' + reqBody.slice(0, 120))
        }
    })

    await test('非 JSON 负载忽略 + remote-end 收尾', async () => {
        const connector = new MockSseConnector()
        connector.script = [
            'not-json',
            '{"choices":[{"index":0,"delta":{"content":"好"}}]}',
            '{"choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}'
        ]
        const { transport } = makeTransport(connector)
        const r = await collectStream(transport)
        if (r.types.indexOf('finish') === -1) {
            throw new Error('流应正常收尾（remote-end）')
        }
        if (r.types.indexOf('error') !== -1) {
            throw new Error('非 JSON 负载不应产出 error chunk')
        }
    })

    await test('错误帧 → error chunk', async () => {
        const connector = new MockSseConnector()
        connector.script = [
            '{"error":{"message":"模型不存在","code":"1211"}}'
        ]
        const { transport } = makeTransport(connector)
        const r = await collectStream(transport)
        if (r.types.indexOf('error') === -1) {
            throw new Error('错误帧应产出 error chunk：' + JSON.stringify(r.types))
        }
    })

    await test('onError → 流错误传播', async () => {
        const connector = new MockSseConnector()
        let captured: any = null
        connector.start = (function (_request: any, handlers: any) {
            captured = handlers
            return { abort(): void {} }
        }) as any
        const { transport } = makeTransport(connector)
        const stream = await transport.sendMessages({
            chatId: 'unit-err',
            trigger: 'submit-message',
            messages: [] as any
        } as any)
        // 先触发错误，再读取（read 应 reject 而非挂起）
        captured.onError({ message: '连接失败', code: 9098003 })
        let errored = ''
        try {
            const reader = stream.getReader()
            while (true) {
                const r = await reader.read()
                if (r.done) {
                    break
                }
            }
        } catch (e: any) {
            errored = e?.message != null ? e.message : String(e)
        }
        await new Promise((resolve) => setTimeout(resolve, 20))
        if (errored.indexOf('连接失败') === -1) {
            throw new Error('流未按预期传播错误：' + (errored || '(无)'))
        }
    })

    await test('abortSignal → connector.abort 联动', async () => {
        const connector = new MockSseConnector()
        const { transport } = makeTransport(connector)
        const controller = new AbortController()
        const stream = await transport.sendMessages({
            chatId: 'unit-abort',
            trigger: 'submit-message',
            abortSignal: controller.signal,
            messages: [{ id: 'u1', role: 'user', parts: [{ type: 'text', text: 'hi' }] } as any]
        } as any)
        const reader = stream.getReader()
        await reader.read()
        controller.abort()
        await new Promise((resolve) => setTimeout(resolve, 20))
        if (connector.abortedCount !== 1) {
            throw new Error('connector.abort 应被调用一次，实际 ' + connector.abortedCount.toString())
        }
    })

    await test('多轮请求互不串扰（新流独立）', async () => {
        const { transport } = makeTransport(new MockSseConnector())
        const r1 = await collectStream(transport)
        const r2 = await collectStream(transport)
        if (r1.types.length !== r2.types.length) {
            throw new Error(`两次流事件数不一致：${r1.types.length} vs ${r2.types.length}`)
        }
        if (r1.textDelta !== r2.textDelta) {
            throw new Error('两次回显文本不一致（协议解析器未复位）')
        }
    })

    await test('reconnectToStream 返回 null（暂不支持续传）', async () => {
        const { transport } = makeTransport(new MockSseConnector())
        const r = await transport.reconnectToStream({ chatId: 'x' })
        if (r !== null) {
            throw new Error('reconnectToStream 应返回 null')
        }
    })

    return results
}
