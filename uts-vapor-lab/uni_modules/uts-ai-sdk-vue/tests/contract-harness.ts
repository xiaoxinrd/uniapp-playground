/**
 * uts-ai-sdk-vue（@ai-sdk/vue + transport 版）的合约测试适配器
 *
 * 将本包的 useChat（@ai-sdk Chat + UniNativeChatTransport）
 * 适配为本包 chat-scenarios.ts 定义的 ChatScenarioHarness。
 * bridge 注入 MockChatBridge，保证场景确定性（无真实网络）。
 */
import { useChat } from '../composables/useChat'
import { MockChatBridge } from './mock-bridge'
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

export function createVueHarness(): ChatScenarioHarness {
    let ctrl: any = null
    let bridge: any = null
    const trace: Array<string> = []
    let tracer: any = null
    return {
        name: 'uts-ai-sdk-vue（@ai-sdk/vue + transport 版）',
        init(_mode: string): void {
            bridge = new MockChatBridge()
            ctrl = useChat({ api: 'mock', bridge, headers: null, body: null })
            trace.length = 0
            if (tracer != null) {
                clearInterval(tracer)
            }
            tracer = setInterval(() => {
                const s = ctrl.chat.status + ':' + ctrl.chat.messages.length
                if (trace[trace.length - 1] !== s) {
                    trace.push(s)
                }
            }, 40)
        },
        send(text: string): void {
            ctrl.send(text)
        },
        stop(): void {
            ctrl.stop()
        },
        regenerate(): void {
            ctrl.regenerate()
        },
        clear(): void {
            ctrl.clear()
        },
        getStatus(): string {
            return ctrl.chat.status
        },
        getMessageCount(): number {
            return ctrl.chat.messages.length
        },
        getLastUserText(): string {
            const m = lastWithRole(ctrl.chat.messages, 'user')
            return m != null ? partsText(m) : ''
        },
        getLastAssistantText(): string {
            const m = lastWithRole(ctrl.chat.messages, 'assistant')
            return m != null ? partsText(m) : ''
        },
        getErrorText(): string {
            const e = ctrl.chat.error
            return e != null && e.message != null ? e.message : ''
        },
        getTrace(): string {
            return trace.join(' → ') + ' | streams: ' + (bridge != null ? bridge.log.join(' ; ') : 'n/a')
        }
    }
}
