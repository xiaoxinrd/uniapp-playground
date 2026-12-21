/**
 * MockChatBridge —— 确定性回显传输桥（合约测试专用）
 *
 * 与原生桥同一契约：start(options, listener) → streamId；stop(streamId)。
 * 按固定节奏（30ms/步）推送 UI Message Stream 协议事件，
 * 回显最后一条用户消息，保证合约断言确定性（无真实网络）。
 */
export interface MockBridgeStartOptions {
    body?: string
}

export class MockChatBridge {
    seq = 0
    /** 每次启动流的请求体摘要（调试用） */
    log: Array<string> = []

    start(api: string, _headersJson: string | null, body: string, listener: (event: any) => void): string {
        this.seq++
        const id = 'mock-' + this.seq.toString()
        const partId = 'mock-part-' + this.seq.toString()

        let trigger = '?'
        let summary = ''
        try {
            const j = JSON.parse(body)
            trigger = j.trigger
            const msgs = Array.isArray(j.messages) ? j.messages : []
            summary = msgs.map((m: any) => m.role.charAt(0) + ':' + m.parts.map((p: any) => p.text).join('').slice(0, 12)).join(' / ')
        } catch {
            summary = 'body-parse-error'
        }
        this.log.push('#' + this.seq.toString() + ' trigger=' + trigger + ' [' + summary + ']')

        let userText = ''
        try {
            const j = JSON.parse(body)
            const msgs = Array.isArray(j.messages) ? j.messages : []
            const last = msgs[msgs.length - 1]
            userText = (last.parts || []).map((p: any) => p.text).join('')
        } catch {
            userText = ''
        }

        const reply = 'Mock 回复：已收到 "' + userText + '"，用于合约测试验证。'
        // 原生桥 payload 事件 = 完整 SSE 事件帧（event/data/id/retry），见 utssdk/interface.uts
        const send = (obj: any): void => {
            listener({ type: 'payload', event: 'message', data: JSON.stringify(obj) })
        }

        const steps: Array<() => void> = []
        steps.push(() => send({ type: 'start', messageId: 'mock-msg-' + this.seq.toString() }))
        steps.push(() => send({ type: 'start-step' }))
        steps.push(() => send({ type: 'text-start', id: partId }))
        for (let i = 0; i < reply.length; i += 4) {
            const delta = reply.slice(i, i + 4)
            steps.push(() => send({ type: 'text-delta', id: partId, delta }))
        }
        steps.push(() => send({ type: 'text-end', id: partId }))
        steps.push(() => send({ type: 'finish-step' }))
        steps.push(() => send({ type: 'finish' }))
        steps.push(() => listener({ type: 'done' }))

        let t = 20
        for (const step of steps) {
            setTimeout(step, t)
            t += 30
        }
        return id
    }

    stop(_streamId: string): void {
        // mock 流无需真正中断（测试场景不断言 mock 中断的残文长度）
    }

    pollEvents(_streamId: string): string {
        // mock 桥走推送通道（listener 直调），拉取通道恒空
        return '{"events":[]}'
    }
}
