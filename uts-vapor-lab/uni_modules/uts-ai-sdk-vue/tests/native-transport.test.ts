/**
 * UniNativeChatTransport 合约单元测试（可注入 mock bridge，不依赖真实网络）
 *
 * 由测试运行页（pages/tests/plugin-tests.uvue）调用执行并展示结果。
 */
import { UniNativeChatTransport } from '../composables/uni-chat-transport'
import { MockChatBridge } from './mock-bridge'

export interface UnitTestResult {
    name: string
    pass: boolean
    message: string
}

interface CollectResult {
    types: Array<string>
    textDelta: string
}

async function collectStream(transport: UniNativeChatTransport): Promise<CollectResult> {
    const stream = await transport.sendMessages({
        chatId: 'unit-c1',
        trigger: 'submit-message',
        messages: [{ id: 'u1', role: 'user', parts: [{ type: 'text', text: 'hi' }] } as any]
    } as any)
    const reader = stream.getReader()
    const result: CollectResult = { types: [], textDelta: '' }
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

export async function runTransportUnitTests(): Promise<Array<UnitTestResult>> {
    const results: Array<UnitTestResult> = []
    const test = async (name: string, fn: () => Promise<void>): Promise<void> => {
        try {
            await fn()
            results.push({ name, pass: true, message: '' })
        } catch (e: any) {
            results.push({ name, pass: false, message: e?.message != null ? e.message : String(e) })
        }
    }

    await test('sendMessages 返回可读流，chunk 按协议顺序到达', async () => {
        const transport = new UniNativeChatTransport({ api: 'mock', bridge: new MockChatBridge() })
        const r = await collectStream(transport)
        const expectHead = ['start', 'start-step', 'text-start']
        for (let i = 0; i < expectHead.length; i++) {
            if (r.types[i] !== expectHead[i]) {
                throw new Error(`第 ${i} 个 chunk 应为 ${expectHead[i]}，实际 ${r.types[i] != null ? r.types[i] : 'undefined'}`)
            }
        }
        if (r.types.indexOf('finish') === -1) {
            throw new Error('缺少 finish 事件')
        }
        if (r.types.some((x) => x === 'done')) {
            throw new Error('哨兵 [DONE] 不应成为 chunk')
        }
    })

    await test('text-delta 聚合后包含回显文本', async () => {
        const transport = new UniNativeChatTransport({ api: 'mock', bridge: new MockChatBridge() })
        const r = await collectStream(transport)
        if (r.textDelta.indexOf('hi') === -1) {
            throw new Error(`回显文本未包含用户消息：${r.textDelta}`)
        }
        if (r.textDelta.length < 10) {
            throw new Error(`回显文本过短：${r.textDelta}`)
        }
    })

    await test('多轮请求互不串扰（新流独立）', async () => {
        const transport = new UniNativeChatTransport({ api: 'mock', bridge: new MockChatBridge() })
        const r1 = await collectStream(transport)
        const r2 = await collectStream(transport)
        if (r1.types.length !== r2.types.length) {
            throw new Error(`两次流事件数不一致：${r1.types.length} vs ${r2.types.length}`)
        }
    })

    await test('Chat 管线集成探针', async () => {
        const m = await import('../composables/useChat')
        const trace: Array<string> = []
        const ctrl = m.useChat({
            api: 'mock',
            bridge: new MockChatBridge(),
            onError: (msg: string) => {
                trace.push('onError: ' + msg)
            }
        })
        const chat = ctrl.chat
        ctrl.send('probe')
        for (let i = 0; i < 20; i++) {
            await new Promise((resolve) => setTimeout(resolve, 250))
            trace.push(`t+${(i + 1) * 250}ms status=${chat.status} count=${chat.messages.length} err=${chat.error != null ? chat.error.message : 'null'}`)
            if (chat.status === 'ready' || chat.status === 'error') {
                break
            }
        }
        const detail = trace.join(' | ')
        if (chat.status !== 'ready') {
            throw new Error('未回到 ready :: ' + detail)
        }
        if (chat.messages.length !== 2) {
            throw new Error(`消息数应为 2，实际 ${chat.messages.length} :: ${detail}`)
        }
    })

    return results
}
