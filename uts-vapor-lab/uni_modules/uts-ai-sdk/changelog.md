# 更新日志

## 0.1.0 / 2026-12-21

- 首版：@ai-sdk/vue 官方行为对齐的适配层（二代精简重写，取代 uts-ai-sdk-vue 路线）
- `useChat`：官方 Chat 类签名（返回官方 Chat 实例，无包装）；官方 ChatInit 字段透传 + api/headers/body 便捷字段
- 预设 `lucis-openai-chat-transport`：lucis-sse 层 + OpenAI Chat Completions 流协议内置解析（delta → start/reasoning-*/text-*/finish-*，`[DONE]` 哨兵，reasoning_content 兼容，错误帧 → error chunk）
- `SseConnector` 抽象：SSE 层唯一接入面，可整体替换（lucis-sse 缺省）
- `SseProtocolParser`（一代非官方抽象）废弃：协议解析收编进各自 transport（官方标准扩展点）
- 原生层完全委托 lucis-sse（`@UTSJS.keepAlive` 解决 js 回调多次调用失效——一代 0.3.0 流式停摆的根因）
- transport 命名规则：`<sse层>-<上游协议>-chat-transport`（AGENTS.md 1.3）
- tests/：transport 单元测试 9 用例 + 合约场景 5 场景 + MockSseConnector
