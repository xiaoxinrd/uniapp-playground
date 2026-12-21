## 1.0.3（2026-12-18）

按 `uni_modules` 规范整改插件清单与目录。

- `uni_modules.platforms`：`-`（不确定）改为 `√`（支持）——uni-app-x 的 `app.android`、`web.chrome`；其余端显式标 `x`（不支持）；`web.safari` 因未实测保留 `-`
- `keywords` 精简到 5 个（规范上限 5）
- 新增 `utssdk/app-android/config.json`（`minSdkVersion: 21`），与官方 uts 插件模板对齐
- 实测：app-android `PASS=7 / FAIL=0`（加 config.json 后重新编译部署复跑）
- 说明：插件 `id` 仍为 `uni-ai-sdk`，不符合 `作者ID-插件英文名称` 格式（`uni` 属保留前缀），仅在本项目内以本地插件方式使用时无影响；如需发布插件市场，需改名

## 1.0.2（2026-12-18）

补齐 `utssdk/web/index.uts`（`fetch` + `ReadableStream.getReader()`），web 平台的取流能力也进 uts 层。

- `lib/transport.ts` 去掉了平台分支，只保留一条消费路径（`openStream` + 20ms `drainStream` 拉取）
- 两端实测：app-android `PASS=7 / FAIL=0`；H5（无头 Chrome）`PASS=7 / FAIL=0`
- 扩展新端只需新增 `utssdk/<platform>/index.uts`，`lib/` 不动

## 1.0.1（2026-12-18）

结构调整为**单包多端**：UTS 能力层并入 `utssdk/app-android`，与业务 TS 层同属一个 `uni_modules` 插件。

- 业务入口改为 `import '@/uni_modules/uni-ai-sdk/index'`（`@/uni_modules/uni-ai-sdk` 保留给 uts 能力层，按 uts 规范解析到 `utssdk/`）
- 实测：app-android（模拟器 API 37）PASS=7 / FAIL=0；H5（无头 Chrome）PASS=7 / FAIL=0
- 补齐扩展其他端的步骤说明（`utssdk/app-ios` 等分平台目录）

## 1.0.0（2026-12-18）

首个可用版本（当时拆成 `uni-ai-sdk` + `uni-ai-sdk-native` 两个包）。

- `useChat(options)`：签名与 `@ai-sdk/vue` 一致，可传 `api` 或 `transport`
- `UniChatTransport` / `createUniChatTransport`：`sendMessages`、`prepareSendMessagesRequest`、`headers`、`body` 与 `DefaultChatTransport` 对齐
- `lib/polyfills.ts`：自动垫 `queueMicrotask`、`structuredClone`、`AbortController`、`ReadableStream/WritableStream/TransformStream`
- `lib/sse.ts`：SSE 分帧 + `data:` 提取 + `[DONE]` 处理
- 从 `ai` 转发常用导出：`tool`、`dynamicTool`、`jsonSchema`、`zodSchema`、`asSchema`、`generateId`、`isToolUIPart`、`lastAssistantMessageIsCompleteWithToolCalls` 等
