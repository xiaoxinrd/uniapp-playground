/**
 * npm postinstall 补丁：把 @vercel/oidc 的浏览器变体（CJS 格式）替换为自包含 ESM 桩。
 *
 * 背景：ai 包的 @ai-sdk/gateway import 了 @vercel/oidc/dist/index-browser.js，
 * 该文件是 esbuild 的 CJS 包装（module.exports/__toCommonJS），而 uts 插件的
 * Rollup 构建不带 @rollup/plugin-commonjs，命名导出不可见 → 解析失败。
 * 该文件本身就是浏览器桩（getVercelOidcToken 返回空串），替换为零功能损失。
 * npm install 时通过 package.json 的 postinstall 自动执行。
 */
import { writeFileSync, existsSync } from 'node:fs'
import path from 'node:path'

const target = path.resolve(process.cwd(), 'node_modules/@vercel/oidc/dist/index-browser.js')
if (!existsSync(target)) {
    console.log('[patch-oidc] 未找到 ' + target + '，跳过')
    process.exit(0)
}

const stub = [
    '// patched by uts-vapor-lab shims/patch-oidc.mjs (CJS -> ESM stub)',
    'export function getContext(...args) { return undefined }',
    "export async function getVercelOidcToken() { return '' }",
    "export function getVercelOidcTokenSync() { return '' }",
    "export async function getVercelRequestId() { return '' }",
    ''
].join('\n')

writeFileSync(target, stub)
console.log('[patch-oidc] 已替换 index-browser.js 为 ESM 桩: ' + target)
