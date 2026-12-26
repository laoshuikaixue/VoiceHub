import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'

const read = (relative: string) => readFileSync(join(import.meta.dirname, relative), 'utf8')

// 新登录覆盖 auth-token 前必须撤销旧 Cookie 对应的会话
const LOGIN_ENTRYPOINTS = [
  '../../server/api/auth/login.post.ts',
  '../../server/api/auth/2fa/verify.post.ts',
  '../../server/api/auth/webauthn/login/verify.post.ts',
  '../../server/api/auth/register.post.ts',
  '../../server/api/auth/oauth-register.post.ts',
  '../../server/api/auth/bind.post.ts',
  '../../server/api/auth/[provider]/callback.get.ts'
]

// 沿用当前会话的令牌刷新与登出不撤销“被替换”会话
const SAME_SESSION_ENDPOINTS = [
  '../../server/api/auth/change-password.post.ts',
  '../../server/api/auth/set-initial-password.post.ts',
  '../../server/api/auth/logout.post.ts'
]

test('覆盖登录 Cookie 的入口都会撤销被替换的旧会话', () => {
  for (const file of LOGIN_ENTRYPOINTS) {
    assert.match(read(file), /revokeReplacedAuthSession\(event\)/, `${file} 未撤销被替换会话`)
  }
})

test('沿用当前会话的接口不调用被替换会话撤销', () => {
  for (const file of SAME_SESSION_ENDPOINTS) {
    assert.doesNotMatch(read(file), /revokeReplacedAuthSession/, file)
  }
})

test('被替换会话撤销复用单会话撤销函数', () => {
  const authSession = read('../../server/utils/auth-session.ts')
  const helper = authSession.match(/export async function revokeReplacedAuthSession[\s\S]*?\n\}/)?.[0] ?? ''
  assert.ok(helper, 'revokeReplacedAuthSession 缺失')
  assert.match(helper, /revokeAuthSession\(userId, sessionId, reason\)/)
})
