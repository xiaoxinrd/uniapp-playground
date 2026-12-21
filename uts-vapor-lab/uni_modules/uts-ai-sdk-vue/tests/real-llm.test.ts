/**
 * 真实 LLM 链路测试（真桥 + 真网络，经本机 /api/llm/chat 代理）
 *
 * 与 mock 系列测试的关键区别：bridge 不注入 —— 直接走当前平台的原生桥
 * （web: fetch 实现；app-android: HttpURLConnection 实现），
 * 补上此前一直缺失的「真实桥 + 真实网络」端到端覆盖。
 *
 * 前置条件：
 * - 启动 server/mock-stream-server.mjs（.env 配置 LLM_API_KEY）
 * - Android 模拟器/真机：adb reverse tcp:8787 tcp:8787
 *
 * 说明：请求统一经 body 透传 thinking disabled，大幅减少 chunk 数，
 * 降低蒸汽模式 js 引擎（尤其模拟器 ARM 翻译层）的逐 chunk 校验压力。
 */
import { useChat } from '../composables/useChat'
import { createOpenAiCompatProtocol } from '../composables/sse-protocol'
import type { UnitTestResult } from './native-transport.test'

const PROXY_API = 'http://127.0.0.1:8787/api/llm/chat'

export async function runRealLlmTests(): Promise<Array<UnitTestResult>> {
    const results: Array<UnitTestResult> = []
    const test = async (name: string, fn: () => Promise<void>): Promise<void> => {
        try {
            await fn()
            results.push({ name, pass: true, message: '' })
        } catch (e: any) {
            results.push({ name, pass: false, message: e?.message != null ? e.message : String(e) })
        }
    }

    /** 轮询等待状态到达目标集（先 sleep 再查，避免竞态到初始 ready 状态） */
    async function waitForStatus(ctrl: any, statuses: Array<string>, timeoutMs: number, intervalMs: number = 400): Promise<boolean> {
        const t0 = Date.now()
        await new Promise((resolve) => setTimeout(resolve, intervalMs))
        while (Date.now() - t0 < timeoutMs) {
            if (statuses.indexOf(ctrl.chat.status) !== -1) {
                return true
            }
            await new Promise((resolve) => setTimeout(resolve, intervalMs))
        }
        return statuses.indexOf(ctrl.chat.status) !== -1
    }

    function textOf(msg: any): string {
        let out = ''
        const parts = msg.parts
        for (let i = 0; i < parts.length; i++) {
            if (parts[i].type === 'text') {
                out += parts[i].text
            }
        }
        return out
    }

    function allPartsText(msg: any): string {
        let out = ''
        const parts = msg.parts
        for (let i = 0; i < parts.length; i++) {
            out += parts[i].text != null ? parts[i].text : ''
        }
        return out
    }

    await test('真实桥单轮：固定标记回复（thinking 关闭）', async () => {
        const errors: Array<string> = []
        const ctrl: any = useChat({
            api: PROXY_API,
            protocol: createOpenAiCompatProtocol(),
            body: { thinking: { type: 'disabled' } },
            onError: (msg: string) => {
                errors.push(msg)
            }
        })
        ctrl.send('只回复两个字：成功')
        const ok = await waitForStatus(ctrl, ['ready', 'error'], 90000)
        if (!ok) {
            throw new Error('90s 未完成：status=' + ctrl.chat.status + '（检查代理服务与 adb reverse）')
        }
        if (ctrl.chat.status !== 'ready') {
            throw new Error('应 ready，实际 ' + ctrl.chat.status + '：' + errors.join('; '))
        }
        if (ctrl.chat.messages.length !== 2) {
            throw new Error('消息数应为 2，实际 ' + ctrl.chat.messages.length)
        }
        const assistant: any = ctrl.chat.messages[1]
        const types: Array<string> = []
        let reasoningLen = 0
        let textLen = 0
        for (let i = 0; i < assistant.parts.length; i++) {
            const p = assistant.parts[i]
            types.push(p.type)
            if (p.type === 'reasoning') {
                reasoningLen += (p.text != null ? p.text : '').length
            } else if (p.type === 'text') {
                textLen += (p.text != null ? p.text : '').length
            }
        }
        console.log('[TEST] real-llm 部件=' + types.join(',') + ' reasoningLen=' + reasoningLen.toString() + ' textLen=' + textLen.toString())
        const text = textOf(assistant)
        if (text.indexOf('成功') === -1) {
            throw new Error('回复未包含标记词：' + text.slice(0, 60))
        }
        // thinking 模型（参数不可关）应产出完整推理部件；若此处长度异常则为数据层问题，与渲染无关
        if (reasoningLen < 30) {
            throw new Error('推理部件仅 ' + reasoningLen.toString() + ' 字符（疑似截断），部件=' + types.join(','))
        }
    })

    await test('真实桥停止：流式中 stop() → ready 且保留部分输出', async () => {
        const errors: Array<string> = []
        const ctrl: any = useChat({
            api: PROXY_API,
            protocol: createOpenAiCompatProtocol(),
            body: { thinking: { type: 'disabled' } },
            onError: (msg: string) => {
                errors.push(msg)
            }
        })
        ctrl.send('写一篇 600 字的短文介绍四季变化')
        const streaming = await waitForStatus(ctrl, ['streaming'], 60000)
        if (!streaming) {
            throw new Error('未进入 streaming：' + ctrl.chat.status + ' :: ' + errors.join('; '))
        }
        ctrl.stop()
        const stopped = await waitForStatus(ctrl, ['ready'], 15000)
        if (!stopped) {
            throw new Error('stop 后未回到 ready：' + ctrl.chat.status + ' :: ' + errors.join('; '))
        }
        if (ctrl.chat.messages.length !== 2) {
            throw new Error('停止后应保留 2 条消息，实际 ' + ctrl.chat.messages.length)
        }
        const assistant: any = ctrl.chat.messages[1]
        if (allPartsText(assistant).length === 0) {
            throw new Error('停止时 assistant 无任何部分输出')
        }
    })

    await test('真实桥错误路径：body.model 透传非法模型 → status=error', async () => {
        const errors: Array<string> = []
        const ctrl: any = useChat({
            api: PROXY_API,
            protocol: createOpenAiCompatProtocol(),
            body: { model: 'not-exist-model-xyz', thinking: { type: 'disabled' } },
            onError: (msg: string) => {
                errors.push(msg)
            }
        })
        ctrl.send('测试错误路径')
        const ok = await waitForStatus(ctrl, ['ready', 'error'], 60000)
        if (!ok) {
            throw new Error('60s 未完成：' + ctrl.chat.status)
        }
        if (ctrl.chat.status !== 'error') {
            throw new Error('应进入 error，实际 ' + ctrl.chat.status)
        }
        if (errors.length === 0 || errors[0].length === 0) {
            throw new Error('onError 未触发或消息为空')
        }
        if (errors[0].indexOf('HTTP') === -1) {
            throw new Error('错误消息应包含 HTTP 状态信息：' + errors[0])
        }
    })

    return results
}
