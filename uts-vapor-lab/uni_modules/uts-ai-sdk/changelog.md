# 更新日志

## 0.1.0 / 2026-12-19

- 首版发布：`useChat` 响应式封装 + `createChat` 底层 API
- web(H5)：fetch + ReadableStream 消费 SSE 流
- app-android：HttpURLConnection + 后台线程消费 SSE，事件经主线程 Handler 派发
- 内置 `mock` 离线模拟传输，无需后端即可联调
- 协议：AI SDK v5 UI Message Stream（text / reasoning 部件，stop / regenerate / clear）
