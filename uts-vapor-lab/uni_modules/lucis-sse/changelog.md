## 1.0.2（2026-09-07）
更改uniappx支持
# lucis-sse 更新日志

## 1.0.1（2026-09-05）
- 修复类型重导出：uni-app x 平台全部公开类型改为 `export type` 导出，避免产生运行时依赖。
## 1.0.0（2026-08-17）
- 首次发布：跨端流式请求 UTS 插件。
- 支持 Android / iOS / HarmonyOS / Web / 微信小程序 五端，兼容 uni-app 与 uni-app x。
- 支持 SSE / Line / JSONL / Raw 四种协议。
- 支持 GET / POST / PUT / PATCH / DELETE、自定义请求头与请求体。
- 支持增量 UTF-8 解码（中文 / Emoji 跨分片不乱码）、Last-Event-ID 续传。
- 支持自动重连（指数退避 / 抖动 / SSE retry / HTTP Retry-After / 状态码覆盖 / 累计预算）。
- 支持网络与前后台恢复、高频回调批处理、业务终止帧。
- 支持指标快照 `getMetrics()` 与脱敏诊断 `exportDiagnostics()`。
- 附带本地零依赖测试服务器与引擎逻辑 Node 验证脚本。
