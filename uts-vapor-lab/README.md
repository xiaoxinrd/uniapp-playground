# uts-vapor-lab

uni-app x 蒸汽模式（vapor）UTS 插件开发与测试工程。

## 已有插件

- **uts-ai-sdk-vue**（`uni_modules/uts-ai-sdk-vue`）：`@ai-sdk/vue` 原包 + 自定义 ChatTransport 路线，流式对话 useChat，兼容 H5 与 Android（蒸汽模式）。测试页 `pages/chat2/chat2.uvue`（mock 离线模式）、`pages/chat3/chat3.uvue`（真实 LLM，经 `/api/llm/chat` 代理）、合约测试 `pages/tests/plugin-tests.uvue`。详见插件内 readme.md

## 本地测试服务

`server/mock-stream-server.mjs`：零依赖 Node 服务，两个端点：

- `POST /api/chat` —— 按 AI SDK v5 UI Message Stream 协议回显流式回复（离线验证原生 SSE 链路）
- `POST /api/llm/chat` —— OpenAI 兼容 LLM 透传代理（key 在 `.env`，见 `.env.example`；智谱/DeepSeek 等通用）

```bash
node server/mock-stream-server.mjs
# 电脑本机:  http://127.0.0.1:8787/api/chat
# 模拟器内:  adb reverse tcp:8787 tcp:8787 后用 http://127.0.0.1:8787/api/chat
#           （本机模拟器 NAT 受 Clash TUN 影响不可用，10.0.2.2 不通，故用 reverse 隧道）
```

聊天页 `pages/chat2/chat2.uvue` 的 `API_URL` 当前指向该服务；改回 `'mock'` 可离线联调。

## 已验证（HBuilderX 5.39 + Android 17 模拟器，蒸汽模式）

- 插件 uts→Kotlin 编译、蒸汽模式整体编译运行
- mock 离线流式对话：发送 / 停止 / 重新生成 / 清空
- 真实网络 SSE：请求体协议（服务端校验）、流式回显渲染、连接超时→错误横幅、读超时健壮性

## 项目状态

- 已在 `manifest.json` 中开启蒸汽模式：`"uni-app-x": { "vapor": true }`
- HBuilderX 版本要求：Android 5.21+ / iOS 5.11+ / 鸿蒙 5.0+ / Web 5.41+

## 使用方式

1. 用 HBuilderX「文件 → 导入 → 从本地目录导入」打开本项目，会被识别为 uni-app x 项目
2. 新建 UTS 插件：右键 `uni_modules` → 新建 uni_modules → 选择 UTS 插件
3. 为每个插件新建测试页面（`pages/`），并在 `pages.json` 中注册
4. 运行到 Android/iOS/鸿蒙/Web 真机或模拟器测试

## 蒸汽模式开发注意

- 仅支持组合式 API（`<script setup lang="uts">`），不支持选项式 API 与 mixin
- 页面 CSS 仅支持简单 class 选择器和分组选择器，建议 BEM 命名
- Android 端 uvue 页面不能直接调用原生 API（含 utsAndroid），必须封装进 UTS 插件
- 条件编译可用 `VUE3-VAPOR` 常量区分蒸汽模式
