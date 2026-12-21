/**
 * @vercel/oidc 的桩模块（仅用于 Android js 层 Rollup 打包的解析垫片）
 *
 * `ai` 包的 @ai-sdk/gateway 模块 import 了 @vercel/oidc，但其浏览器变体
 * index-browser.js 并不导出这些符号，导致 uts 插件的 Rollup 构建解析失败。
 * 我们不使用 gateway（provider 动态接入），这些函数永远不会被调用，桩即可。
 * 通过 vite.config.ts 的 resolve.alias 生效。
 */

export function getContext(..._args: any[]): any {
    return undefined
}

export async function getVercelOidcToken(..._args: any[]): Promise<string> {
    return ''
}

export async function getVercelRequestId(..._args: any[]): Promise<string> {
    return ''
}

export default { getContext, getVercelOidcToken, getVercelRequestId }
