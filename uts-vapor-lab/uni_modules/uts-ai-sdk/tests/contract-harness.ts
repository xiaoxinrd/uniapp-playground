/**
 * uts-ai-sdk（@ai-sdk/vue 官方对齐版）的合约测试适配器
 *
 * 将本包的 useChat（官方 Chat 类 + 预设 lucis transport）
 * 适配为本包 chat-scenarios.ts 定义的 ChatScenarioHarness。
 * transport 注入 MockSseConnector，保证场景确定性（无真实网络）。
 */
import { useChat } from '../composables/useChat'
import { MockSseConnector } from './mock-sse'
import type { ChatScenarioHarness } from './chat-scenarios'

function partsText(m: any): string {
    const parts = m.parts
    let out = ''
    for (let i = 0; i < parts.length; i++) {
        out += parts[i].text
    }
    return out
}

function lastWithRole(messages: Array<any>, role: string): any {
    for (let i = messages.length - 1; i >= 0; i--) {
        if (messages[i].role === role) {
            return messages[i]
        }
    }
    return null
}

export function createSdkHarness(): ChatScenarioHarness {
    let ctrl: any = null
    let connector: any = null
    const trace: Array<string> = []
    let tracer: any = null
    return {
        name: 'uts-ai-sdk（@ai-sdk/vue 官方对齐版）',
        init(_mode: string): void {
            connector = new MockSseConnector()
            ctrl = useChat({ transport: createMockTransport(connector) })
            trace.length = 0
            if (tracer != null) {
                clearInterval(tracer)
            }
            tracer = setInterval(() => {
                const s = ctrl.status + ':' + ctrl.messages.length
                if (trace[trace.length - 1] !== s) {
                    trace.push(s)
                }
            }, 40)
        },
        send(text: string): void {
            ctrl.sendMessage({ text: text })
        },
        stop(): void {
            ctrl.stop()
        },
        regenerate(): void {
            ctrl.regenerate()
        },
        clear(): void {
            ctrl.messages = []
        },
        getStatus(): string {
            return ctrl.status
        },
        getMessageCount(): number {
            return ctrl.messages.length
        },
        getLastUserText(): string {
            const m = lastWithRole(ctrl.messages, 'user')
            return m != null ? partsText(m) : ''
        },
        getLastAssistantText(): string {
            const m = lastWithRole(ctrl.messages, 'assistant')
            return m != null ? partsText(m) : ''
        },
        getErrorText(): string {
            const e = ctrl.error
            return e != null && e.message != null ? e.message : ''
        },
        getTrace(): string {
            return trace.join(' → ') + ' | requests: ' + (connector != null ? connector.requests.length.toString() : 'n/a')
        }
    }
}

/** mock transport（独立函数避免与 init 闭包耦合，便于复用） */
import { createLucisOpenAiChatTransport } from '../composables/transports/lucis-openai-chat-transport'
function createMockTransport(connector: MockSseConnector): any {
    return createLucisOpenAiChatTransport({ api: 'mock://chat', connector: connector })
}
