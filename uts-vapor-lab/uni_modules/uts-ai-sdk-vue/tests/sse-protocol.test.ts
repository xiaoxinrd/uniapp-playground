/**
 * SSE 协议层单元测试（可注入协议 + mock bridge，不依赖真实网络）
 *
 * 覆盖：
 * - 默认协议（uiMessageStreamProtocol）帧解析回归：UI Message Stream data → chunk（行为同 0.1.0）
 * - 桥事件完整字段透传：event / id / retry / data 到达协议层
 * - 自定义协议注入 + isDone 命中提前收尾（close + bridge.stop）
 * - createOpenAiCompatProtocol：OpenAI 风格帧 → 正确 chunk 序列、文本聚合、多轮复位（含 useChat 管线集成）
 *
 * 由测试运行页（pages/tests/plugin-tests.uvue）调用执行并展示结果。
 */
import { UniNativeChatTransport } from '../composables/uni-chat-transport'
import type { UniTransportBridge } from '../composables/uni-chat-transport'
import { useChat } from '../composables/useChat'
import { uiMessageStreamProtocol, createOpenAiCompatProtocol } from '../composables/sse-protocol'
import type { SseStreamEvent } from '../composables/sse-protocol'
import type { UnitTestResult } from './native-transport.test'

/** 按序回吐预置帧的最小桥（异步派发，模拟网络事件到达） */
function frameBridge(frames: Array<any>, onStop?: (id: string) => void): UniTransportBridge {
    return {
        start(_api: string, _headersJson: string | null, _body: string, listener: (event: any) => void): string {
            let t = 0
            for (const f of frames) {
                const frame = f
                setTimeout(() => listener(frame), t)
                t += 5
            }
            setTimeout(() => listener({ type: 'done' }), t)
            return 'frame-1'
        },
        stop(id: string): void {
            if (onStop != null) {
                onStop(id)
            }
        },
        pollEvents(_streamId: string): string {
            return '{"events":[]}'
        }
    }
}

/** 拉取专用桥：事件只经 pollEvents 投递（start 的 listener 从不收到数据帧），模拟生产桥数据通道 */
function pollBridge(frames: Array<any>, onStop?: (id: string) => void): UniTransportBridge {
    return {
        start(_api: string, _headersJson: string | null, _body: string, listener: (event: any) => void): string {
            // 仅发一个轻通知（模拟生产桥首帧通知），数据全部留在拉取队列
            setTimeout(() => listener({ type: 'notify' }), 0)
            return 'poll-1'
        },
        stop(id: string): void {
            if (onStop != null) {
                onStop(id)
            }
        },
        pollEvents(_streamId: string): string {
            if (frames.length > 0) {
                const batch = frames.splice(0, frames.length)
                return '{"events":[' + batch.map((f) => JSON.stringify(f)).join(',') + ']}'
            }
            return '{"events":[]}'
        }
    }
}

interface CollectResult {
    types: Array<string>
    textDelta: string
}

async function collectStream(transport: UniNativeChatTransport): Promise<CollectResult> {
    const stream = await transport.sendMessages({
        chatId: 'proto-c1',
        trigger: 'submit-message',
        messages: [{ id: 'u1', role: 'user', parts: [{ type: 'text', text: 'hi' }] } as any]
    } as any)
    const reader = stream.getReader()
    const result: CollectResult = { types: [], textDelta: '' }
    while (true) {
        const r = await reader.read()
        if (r.done) {
            break
        }
        const chunk: any = r.value
        result.types.push(chunk.type)
        if (chunk.type === 'text-delta') {
            result.textDelta += chunk.delta
        }
    }
    return result
}

export async function runSseProtocolTests(): Promise<Array<UnitTestResult>> {
    const results: Array<UnitTestResult> = []
    const test = async (name: string, fn: () => Promise<void>): Promise<void> => {
        try {
            await fn()
            results.push({ name, pass: true, message: '' })
        } catch (e: any) {
            results.push({ name, pass: false, message: e?.message != null ? e.message : String(e) })
        }
    }

    await test('默认协议：UI Message Stream data 帧 → chunk，[DONE]/非 JSON 忽略', async () => {
        const start = uiMessageStreamProtocol.parse({ event: 'message', data: '{"type":"start","messageId":"m1"}' })
        if (start.length !== 1 || start[0].type !== 'start') {
            throw new Error('start 帧应产出 1 个 start chunk，实际 ' + JSON.stringify(start))
        }
        const empty = uiMessageStreamProtocol.parse({ event: 'delta', data: '' })
        if (empty.length !== 0) {
            throw new Error('空 data 帧应被忽略')
        }
        const sentinel = uiMessageStreamProtocol.parse({ event: 'message', data: '[DONE]' })
        if (sentinel.length !== 0) {
            throw new Error('[DONE] 哨兵不应产出 chunk')
        }
        const junk = uiMessageStreamProtocol.parse({ event: 'message', data: 'not-json' })
        if (junk.length !== 0) {
            throw new Error('非 JSON 负载应被忽略')
        }
        if (uiMessageStreamProtocol.isDone != null && !uiMessageStreamProtocol.isDone({ event: 'message', data: '[DONE]' })) {
            throw new Error('默认协议未识别 [DONE] 哨兵')
        }
    })

    await test('桥事件完整字段透传：event/id/retry/data 到达协议层', async () => {
        const seen: Array<SseStreamEvent> = []
        const captureProtocol = {
            parse: (ev: SseStreamEvent): any[] => {
                seen.push(ev)
                return []
            }
        }
        const transport = new UniNativeChatTransport({
            api: 'mock',
            protocol: captureProtocol,
            bridge: frameBridge([
                { type: 'payload', event: 'delta', id: 'evt-1', data: '{"a":1}' },
                { type: 'payload', event: 'message', data: '{"b":2}', retry: 1500 },
                { type: 'payload', event: 'message', data: '' }
            ])
        })
        const r = await collectStream(transport)
        if (seen.length !== 3) {
            throw new Error('协议层应收到 3 帧，实际 ' + seen.length + ' :: ' + JSON.stringify(r.types))
        }
        if (seen[0].event !== 'delta' || seen[0].id !== 'evt-1' || seen[0].data !== '{"a":1}' || seen[0].retry !== undefined) {
            throw new Error('第 1 帧字段不符：' + JSON.stringify(seen[0]))
        }
        if (seen[1].retry !== 1500 || seen[1].id !== undefined || seen[1].event !== 'message') {
            throw new Error('第 2 帧字段不符：' + JSON.stringify(seen[1]))
        }
        if (seen[2].data !== '') {
            throw new Error('第 3 帧空 data 不符：' + JSON.stringify(seen[2]))
        }
    })

    await test('自定义协议 + isDone 提前收尾：流关闭且 bridge.stop 被调用', async () => {
        const stopped: Array<string> = []
        const customProtocol = {
            parse: (ev: SseStreamEvent): any[] => {
                if (ev.data === 'part1') {
                    return [{ type: 'text-delta', id: 't', delta: 'part1' } as any]
                }
                return []
            },
            isDone: (ev: SseStreamEvent): boolean => {
                return ev.data === '@@END@@'
            }
        }
        const transport = new UniNativeChatTransport({
            api: 'mock',
            protocol: customProtocol,
            bridge: frameBridge([
                { type: 'payload', event: 'message', data: 'part1' },
                { type: 'payload', event: 'message', data: '@@END@@' }
            ], (id) => stopped.push(id))
        })
        const r = await collectStream(transport)
        if (r.textDelta !== 'part1') {
            throw new Error('自定义协议产出文本不符：' + r.textDelta)
        }
        if (stopped.length !== 1 || stopped[0] !== 'frame-1') {
            throw new Error('isDone 命中应触发 bridge.stop：' + JSON.stringify(stopped))
        }
    })

    await test('拉取通道：数据全部经 pollEvents 投递（通知仅触发）', async () => {
        const transport = new UniNativeChatTransport({
            api: 'mock',
            bridge: pollBridge([
                { type: 'payload', event: 'message', data: '{"type":"start","messageId":"m1"}' },
                { type: 'payload', event: 'message', data: '{"type":"text-delta","id":"t","delta":"你好"}' },
                { type: 'payload', event: 'message', data: '[DONE]' }
            ])
        })
        const r = await collectStream(transport)
        if (r.types[0] !== 'start') {
            throw new Error('拉取通道首 chunk 应为 start：' + JSON.stringify(r.types))
        }
        if (r.textDelta.indexOf('你好') === -1) {
            throw new Error('拉取通道文本不符：' + r.textDelta)
        }
        if (r.types.indexOf('done') !== -1) {
            throw new Error('[DONE] 哨兵不应成为 chunk')
        }
    })

    await test('OpenAI 兼容协议：chunk 序列、文本聚合与多轮复位', async () => {
        const protocol = createOpenAiCompatProtocol()
        const t1 = protocol.parse({ event: 'message', data: '{"id":"c-1","choices":[{"delta":{"role":"assistant","content":"你"}}]}' })
        const t1Types = t1.map((c) => c.type).join(',')
        if (t1Types !== 'start,start-step,text-start,text-delta') {
            throw new Error('首个内容帧 chunk 序列不符：' + t1Types)
        }
        const t2 = protocol.parse({ event: 'message', data: '{"choices":[{"delta":{"content":"好"}}]}' })
        if (t2.length !== 1 || t2[0].type !== 'text-delta') {
            throw new Error('后续内容帧应为单个 text-delta：' + JSON.stringify(t2))
        }
        const t3 = protocol.parse({ event: 'message', data: '{"choices":[{"delta":{},"finish_reason":"stop"}]}' })
        const t3Types = t3.map((c) => c.type).join(',')
        if (t3Types !== 'text-end,finish-step,finish') {
            throw new Error('finish_reason 帧 chunk 序列不符：' + t3Types)
        }
        // 收尾后的同轮噪声帧应被忽略
        const t4 = protocol.parse({ event: 'message', data: '{"choices":[{"delta":{"content":"noise"}}]}' })
        if (t4.length !== 0) {
            throw new Error('finish 后的同轮帧应被忽略：' + JSON.stringify(t4))
        }
        // 新一轮（transport 会调 reset）应重新产出 start 序列
        if (protocol.reset != null) {
            protocol.reset()
        }
        const t5 = protocol.parse({ event: 'message', data: '{"id":"c-2","choices":[{"delta":{"content":"新"}}]}' })
        if (t5.map((c) => c.type).join(',') !== 'start,start-step,text-start,text-delta') {
            throw new Error('reset 后未重新产出 start 序列：' + JSON.stringify(t5.map((c) => c.type)))
        }
    })

    await test('OpenAI 兼容协议 + useChat 管线集成探针', async () => {
        const bridge = frameBridge([
            { type: 'payload', event: 'message', data: '{"id":"c-1","choices":[{"delta":{"role":"assistant","content":"Mock OpenAI 协议回复，包含用户输入：hi"}}]}' },
            { type: 'payload', event: 'message', data: '{"choices":[{"delta":{},"finish_reason":"stop"}]}' },
            { type: 'payload', event: 'message', data: '[DONE]' }
        ])
        const ctrl = useChat({
            api: 'mock',
            protocol: createOpenAiCompatProtocol(),
            bridge,
            onError: null
        })
        const chat = ctrl.chat
        ctrl.send('hi')
        for (let i = 0; i < 20; i++) {
            await new Promise((resolve) => setTimeout(resolve, 250))
            if (chat.status === 'ready' || chat.status === 'error') {
                break
            }
        }
        if (chat.status !== 'ready') {
            throw new Error('未回到 ready :: status=' + chat.status + ' err=' + (chat.error != null ? chat.error.message : 'null'))
        }
        if (chat.messages.length !== 2) {
            throw new Error('消息数应为 2，实际 ' + chat.messages.length)
        }
        const assistant: any = chat.messages[1]
        let text = ''
        for (let i = 0; i < assistant.parts.length; i++) {
            text += assistant.parts[i].text
        }
        if (text.indexOf('hi') === -1) {
            throw new Error('聚合文本未包含用户输入：' + text)
        }
    })

    return results
}
