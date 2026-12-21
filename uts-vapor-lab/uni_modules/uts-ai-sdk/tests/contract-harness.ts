/**
 * uts-ai-sdk（协议重写版）的合约测试适配器
 *
 * 将本包的 useChat/ChatController 适配为共享场景清单（tests/chat-scenarios.ts）
 * 定义的 ChatScenarioHarness，使两包可执行同一组合约场景。
 *
 * 本文件为新增测试资产，不修改包内任何既有实现。
 */
import { useChat } from '@/uni_modules/uts-ai-sdk/composables/useChat.uts'
import type { ChatScenarioHarness } from '@/tests/chat-scenarios'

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
    return {
        name: 'uts-ai-sdk（协议重写版）',
        init(_mode: string): void {
            ctrl = useChat({ api: 'mock', id: '', headers: null, body: null, initialMessages: null, onError: null })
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
            return ctrl.state.status
        },
        getMessageCount(): number {
            return ctrl.state.messages.length
        },
        getLastUserText(): string {
            const m = lastWithRole(ctrl.state.messages, 'user')
            return m != null ? partsText(m) : ''
        },
        getLastAssistantText(): string {
            const m = lastWithRole(ctrl.state.messages, 'assistant')
            return m != null ? partsText(m) : ''
        },
        getErrorText(): string {
            const e = ctrl.state.error
            return e != null ? e.message : ''
        }
    }
}
