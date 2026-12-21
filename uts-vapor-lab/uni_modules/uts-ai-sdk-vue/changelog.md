# 更新日志

## 0.1.0 / 2026-12-19

- 首版：@ai-sdk/vue 原包 + 自定义 ChatTransport 路线
- 原生传输桥（回调式）：web(fetch + ReadableStream) / app-android(HttpURLConnection + 后台线程 + 主线程派发)
- UniNativeChatTransport：原生桥事件 → ReadableStream<UIMessageChunk>（过滤 [DONE] 哨兵、abortSignal 联动 stop）
- Web 全局 polyfill：ReadableStream / WritableStream / TransformStream / AbortController / structuredClone / queueMicrotask
- tests/：MockChatBridge（确定性回显桥）+ transport 合约单元测试 + 共享场景适配器
