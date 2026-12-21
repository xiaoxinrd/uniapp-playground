/**
 * 双包共享的 Chat 合约场景清单（功能一致性锚点）
 *
 * uts-ai-sdk（协议重写版）与 uts-ai-sdk-vue（@ai-sdk/vue + transport 版）
 * 各自提供 ChatScenarioHarness 适配器，执行同一组场景；
 * 任一包改动导致场景失败即破坏功能一致性。
 *
 * 场景约定：harness 以 mock（确定性回显流）运行，不依赖真实网络。
 */
export interface ChatScenarioHarness {
    /** 实现包的名称 */
    name: string
    /** 每个场景开始前调用，创建全新会话 */
    init(mode: string): void
    send(text: string): void
    stop(): void
    regenerate(): void
    clear(): void
    getStatus(): string
    getMessageCount(): number
    /** 从消息末尾向前找最后一条 role=user 的全部 text 聚合 */
    getLastUserText(): string
    /** 从消息末尾向前找最后一条 role=assistant 的全部 text 聚合 */
    getLastAssistantText(): string
    getErrorText(): string
    /** 可选：状态轨迹采样（失败时帮助定位时序问题） */
    getTrace?: () => string
}

export interface ScenarioContext {
    h: ChatScenarioHarness
    /** 等待状态回到 ready（默认 15s 超时） */
    waitReady: (timeoutMs?: number) => Promise<boolean>
    sleep: (ms: number) => Promise<void>
}

export interface ScenarioResult {
    id: string
    name: string
    pass: boolean
    message: string
}

export interface ChatScenario {
    id: string
    name: string
    /** 返回 null 表示通过，返回字符串为失败原因 */
    run: (ctx: ScenarioContext) => Promise<string | null>
}

export function waitUntil(fn: () => boolean, timeoutMs: number = 15000, intervalMs: number = 100): Promise<boolean> {
    return new Promise((resolve) => {
        const started = Date.now()
        const tick = (): void => {
            if (fn()) {
                resolve(true)
                return
            }
            if (Date.now() - started >= timeoutMs) {
                resolve(false)
                return
            }
            setTimeout(tick, intervalMs)
        }
        tick()
    })
}

export const chatScenarios: Array<ChatScenario> = [
    {
        id: 's1',
        name: '发送后流式回复并回到 ready',
        run: async ({ h, waitReady, sleep }: ScenarioContext): Promise<string | null> => {
            h.send('hello')
            if (!(await waitReady())) {
                return '15s 内未回到 ready'
            }
            // 状态 ready 后消息 job 可能尚未落定，等待沉淀再断言
            await sleep(400)
            if (h.getMessageCount() !== 2) {
                return `消息数应为 2，实际 ${h.getMessageCount()}`
            }
            if (h.getLastUserText() !== 'hello') {
                return `最后一条用户消息不符：${h.getLastUserText()}`
            }
            if (h.getLastAssistantText().length < 10) {
                return `AI 回复过短：${h.getLastAssistantText()}`
            }
            if (h.getStatus() !== 'ready') {
                return `状态应为 ready，实际 ${h.getStatus()}`
            }
            return null
        }
    },
    {
        id: 's2',
        name: '多轮发送消息累积',
        run: async ({ h, waitReady, sleep }: ScenarioContext): Promise<string | null> => {
            h.send('first')
            if (!(await waitReady())) {
                return '第一轮 15s 内未回到 ready'
            }
            await sleep(400)
            h.send('second')
            if (!(await waitReady())) {
                return '第二轮 15s 内未回到 ready'
            }
            await sleep(400)
            if (h.getMessageCount() !== 4) {
                return `消息数应为 4，实际 ${h.getMessageCount()}`
            }
            if (h.getLastUserText() !== 'second') {
                return `最后用户消息不符：${h.getLastUserText()}`
            }
            return null
        }
    },
    {
        id: 's3',
        name: '重新生成不累积消息',
        run: async ({ h, waitReady, sleep }: ScenarioContext): Promise<string | null> => {
            h.send('regen')
            if (!(await waitReady())) {
                return '首轮 15s 内未回到 ready'
            }
            await sleep(400)
            h.regenerate()
            if (!(await waitReady())) {
                return '重新生成 15s 内未回到 ready'
            }
            await sleep(400)
            if (h.getMessageCount() !== 2) {
                return `重新生成后消息数应为 2，实际 ${h.getMessageCount()}`
            }
            if (h.getLastAssistantText().length < 10) {
                return '重新生成后回复为空'
            }
            return null
        }
    },
    {
        id: 's4',
        name: '停止后回到 ready 且保留消息',
        run: async ({ h, waitReady, sleep }: ScenarioContext): Promise<string | null> => {
            h.send('to-stop')
            await sleep(250)
            h.stop()
            if (!(await waitReady())) {
                return '停止后 15s 内未回到 ready'
            }
            if (h.getMessageCount() !== 2) {
                return `消息数应为 2，实际 ${h.getMessageCount()}`
            }
            return null
        }
    },
    {
        id: 's5',
        name: '清空会话',
        run: async ({ h, waitReady, sleep }: ScenarioContext): Promise<string | null> => {
            h.send('to-clear')
            if (!(await waitReady())) {
                return '首轮 15s 内未回到 ready'
            }
            await sleep(400)
            h.clear()
            if (h.getMessageCount() !== 0) {
                return `清空后消息数应为 0，实际 ${h.getMessageCount()}`
            }
            if (h.getStatus() !== 'ready') {
                return `清空后状态应为 ready，实际 ${h.getStatus()}`
            }
            return null
        }
    }
]

/** 对一个实现包执行全部场景 */
export async function runScenarios(createHarness: (mode: string) => ChatScenarioHarness): Promise<Array<ScenarioResult>> {
    const out: Array<ScenarioResult> = []
    for (const scenario of chatScenarios) {
        const h = createHarness('mock')
        const ctx: ScenarioContext = {
            h: h,
            waitReady: (timeoutMs?: number): Promise<boolean> => {
                // 要求 ready「稳定」：fast mock 流会让 @ai-sdk 的 jobExecutor 排空滞后，
                // 状态可能在 ready 后被滞后的 chunk job 写回 streaming，因此需确认 500ms 内不再变化
                const deadline = Date.now() + (timeoutMs != null ? timeoutMs : 15000)
                return new Promise((resolve) => {
                    const tick = (): void => {
                        if (Date.now() >= deadline) {
                            resolve(h.getStatus() === 'ready')
                            return
                        }
                        if (h.getStatus() !== 'ready') {
                            setTimeout(tick, 100)
                            return
                        }
                        setTimeout(() => {
                            if (h.getStatus() === 'ready') {
                                resolve(true)
                            } else {
                                tick()
                            }
                        }, 500)
                    }
                    tick()
                })
            },
            sleep: (ms: number): Promise<void> => {
                return new Promise((resolve) => setTimeout(resolve, ms))
            }
        }
        try {
            h.init('mock')
            const fail = await scenario.run(ctx)
            if (fail == null) {
                out.push({ id: scenario.id, name: scenario.name, pass: true, message: '' })
            } else {
                const trace = h.getTrace != null ? h.getTrace() : 'n/a'
                out.push({ id: scenario.id, name: scenario.name, pass: false, message: fail + ' | trace: ' + trace })
            }
        } catch (e: any) {
            out.push({ id: scenario.id, name: scenario.name, pass: false, message: e?.message != null ? e.message : String(e) })
        }
    }
    return out
}
