// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { AccountPanel } from '../src/renderer/src/components/AccountPanel'
import type { AuthBridge, AuthStatusPayload } from '../src/renderer/src/lib/ipc-types'

const project = 'https://example.supabase.co'
const connected = { configured: true, signedIn: false }
const signedIn = { configured: true, signedIn: true, user: { id: '1', email: 'reader@example.org', provider: 'email' } }
let host: HTMLDivElement
let root: Root

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  host = document.createElement('div')
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root.unmount())
  vi.unstubAllGlobals()
})

async function show(status: AuthStatusPayload, initialStatus = Promise.resolve(status)) {
  const auth = {
    status: () => initialStatus,
    config: async () => ({ configured: status.configured, hasKey: status.configured, url: status.configured ? project : '' }),
    setConfig: vi.fn<AuthBridge['setConfig']>().mockResolvedValue({ ...connected, ok: true }),
    signIn: vi.fn(async () => ({ ...signedIn, ok: true, message: '登录成功' })),
    signUp: vi.fn(async () => ({ ...connected, ok: true, message: '请确认邮箱' })),
    github: vi.fn(async () => ({ ...connected, ok: true })),
    signOut: vi.fn(async () => ({ ...connected, ok: true })),
    onChanged: vi.fn<AuthBridge['onChanged']>(() => () => {})
  } satisfies AuthBridge
  vi.stubGlobal('meerkat', { auth })
  await act(async () => root.render(<AccountPanel />))
  return auth
}

function button(text: string) {
  const el = [...host.querySelectorAll('button')].find(b => b.textContent === text)
  expect(el, text).toBeDefined()
  return el!
}

function field(text: string) {
  const el = [...host.querySelectorAll('label')].find(l => l.textContent?.includes(text))?.querySelector('input')
  expect(el, text).toBeTruthy()
  return el!
}

async function fill(label: string, value: string) {
  const input = field(label)
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

async function click(name: string) {
  await act(async () => button(name).click())
}

it('登录回调先到时，初次读取的旧状态不会重新显示登录表单', async () => {
  const pending = Promise.withResolvers<AuthStatusPayload>()
  const auth = await show(connected, pending.promise)
  await act(async () => auth.onChanged.mock.calls[0]![0](signedIn))
  await act(async () => pending.resolve(connected))
  expect(host.textContent).toContain(signedIn.user.email)
  expect(host.querySelector('input')).toBeNull()
})

it('本地使用默认不展示接入参数，主动展开后才能配置账号服务', async () => {
  const auth = await show({ configured: false, signedIn: false })
  expect(host.textContent).toContain('无需登录')
  expect(host.textContent?.match(/同步/g)).toHaveLength(1)
  expect(host.querySelector('input')).toBeNull()
  expect(host.textContent).not.toMatch(/anon key|GitHub|callback/i)
  const disclosure = button('配置 Supabase')
  expect(disclosure.getAttribute('aria-expanded')).toBe('false')
  await click('配置 Supabase')
  expect(disclosure.getAttribute('aria-expanded')).toBe('true')
  expect(host.textContent).toContain('meerkat://auth/callback')
  expect(button('连接并保存').disabled).toBe(true)
  await fill('项目 URL', project)
  expect(field('anon key').type).toBe('password')
  await fill('anon key', 'example')
  expect(auth.setConfig).not.toHaveBeenCalled()
  await click('连接并保存')
  expect(auth.setConfig).toHaveBeenCalledWith({ url: project, key: 'example' })
  expect(button('连接设置').getAttribute('aria-expanded')).toBe('false')
  await click('连接设置')
  expect(field('项目 URL').value).toBe(project)
  expect(field('anon key').value).toBe('')
})

it('已配置的账号可注册、用邮箱或 GitHub 登录和退出，登录后仍明确不跨设备同步', async () => {
  const auth = await show(connected)
  expect(host.textContent?.match(/同步/g)).toHaveLength(1)
  await click('使用 GitHub 登录')
  expect(auth.github).toHaveBeenCalledOnce()
  await fill('邮箱', signedIn.user.email)
  await fill('密码', 'example1')
  await click('注册')
  expect(auth.signUp).toHaveBeenCalledWith({ email: signedIn.user.email, password: 'example1' })
  expect(host.textContent).toContain('请确认邮箱')
  await fill('密码', 'example2')
  await click('登录')
  expect(auth.signIn).toHaveBeenCalledWith({ email: signedIn.user.email, password: 'example2' })
  expect(host.textContent).toContain(signedIn.user.email)
  expect(host.textContent).toContain('不会跨设备同步')
  expect(host.textContent).not.toContain('登录成功')
  await click('退出登录')
  expect(auth.signOut).toHaveBeenCalledOnce()
  expect(field('密码').value).toBe('')
})

it('更改连接失败后可继续编辑，也可收起配置回到原来的登录入口', async () => {
  const auth = await show(connected)
  auth.setConfig.mockResolvedValueOnce({ ok: false, configured: false, signedIn: false, error: '请核对项目地址' })
  await click('连接设置')
  await fill('anon key', 'example')
  await click('保存连接')
  expect(host.textContent).toContain('请核对项目地址')
  expect(field('项目 URL').value).toBe(project)
  await click('收起配置')
  expect(button('使用 GitHub 登录')).toBeDefined()
  expect(host.textContent).not.toContain('请核对项目地址')
})
