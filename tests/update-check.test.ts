import { describe, it, expect, vi } from 'vitest'
import {
  checkForUpdate,
  isUpdateCheckDue,
  pickReleaseAsset,
  recheckUpdateForVersion,
  UPDATE_CHECK_INTERVAL_MS,
  UPDATE_CHECK_RETRY_MS,
  type FetchLike
} from '../src/main/update-check'

function respond(body: unknown, status = 200): FetchLike {
  return vi.fn().mockResolvedValue({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body
  })
}

const release = (tag: string, assets: unknown[] = []) => ({
  tag_name: tag,
  html_url: `https://github.com/husleng24/meerkat/releases/tag/${tag}`,
  published_at: '2026-11-01T00:00:00Z',
  draft: false,
  prerelease: false,
  assets
})

const version = 'v0.2.0'
const assets = [
  { name: 'Meerkat-0.2.0-arm64.dmg', browser_download_url: 'https://github.com/husleng24/meerkat/releases/download/v0.2.0/Meerkat-0.2.0-arm64.dmg',
    url: 'https://github.com/husleng24/meerkat/releases/download/v0.2.0/Meerkat-0.2.0-arm64.dmg', size: 151 },
  { name: 'Meerkat-0.2.0-portable.exe', browser_download_url: 'https://github.com/husleng24/meerkat/releases/download/v0.2.0/Meerkat-0.2.0-portable.exe',
    url: 'https://github.com/husleng24/meerkat/releases/download/v0.2.0/Meerkat-0.2.0-portable.exe', size: 123 },
  { name: 'Meerkat-0.2.0-x64.dmg', browser_download_url: 'https://github.com/husleng24/meerkat/releases/download/v0.2.0/Meerkat-0.2.0-x64.dmg',
    url: 'https://github.com/husleng24/meerkat/releases/download/v0.2.0/Meerkat-0.2.0-x64.dmg', size: 158 },
  { name: 'Meerkat-0.2.0-x64.exe', browser_download_url: 'https://github.com/husleng24/meerkat/releases/download/v0.2.0/Meerkat-0.2.0-x64.exe',
    url: 'https://github.com/husleng24/meerkat/releases/download/v0.2.0/Meerkat-0.2.0-x64.exe', size: 136 }
]

describe('检查 GitHub Release', () => {
  it('有更新版本时给出下载地址与 changelog', async () => {
    const r = await checkForUpdate(
      respond({ ...release('v0.2.0'), body: '## 新增\n- 升级提醒' }),
      { current: '0.1.0' }
    )
    expect(r).toMatchObject({ ok: true, latest: 'v0.2.0', hasUpdate: true })
    expect(r.url).toContain('/releases/tag/v0.2.0')
    expect(r.notes).toContain('升级提醒')
  })

  it('同版本或更旧的版本不算更新', async () => {
    expect((await checkForUpdate(respond(release('v0.1.0')), { current: '0.1.0' })).hasUpdate).toBe(false)
    expect((await checkForUpdate(respond(release('v0.0.9')), { current: '0.1.0' })).hasUpdate).toBe(false)
  })

  it('草稿或预发布不提醒', async () => {
    const draft = { ...release('v0.2.0'), draft: true }
    const pre = { ...release('v0.2.0'), prerelease: true }
    expect((await checkForUpdate(respond(draft), { current: '0.1.0' })).hasUpdate).toBe(false)
    expect((await checkForUpdate(respond(pre), { current: '0.1.0' })).hasUpdate).toBe(false)
  })

  it('404 / 403 / 网络错误都返回可读原因，而不是抛异常', async () => {
    expect(await checkForUpdate(respond({}, 404), { current: '0.1.0' })).toMatchObject({
      ok: false,
      error: expect.stringContaining('仓库可能未公开')
    })
    expect(await checkForUpdate(respond({}, 403), { current: '0.1.0' })).toMatchObject({
      ok: false,
      error: expect.stringContaining('限流')
    })
    const boom: FetchLike = vi.fn().mockRejectedValue(new Error('offline'))
    expect(await checkForUpdate(boom, { current: '0.1.0' })).toMatchObject({ ok: false, error: '无法访问 GitHub' })
  })

  it('返回结构不对时不误报', async () => {
    expect((await checkForUpdate(respond({}), { current: '0.1.0' })).ok).toBe(false)
  })
})

describe('选择当前设备的安装包', () => {
  it('macOS 按架构选 dmg，Windows x64 选安装版而不是便携版', async () => {
    const from = (platform: string, arch: string) =>
      checkForUpdate(respond({ ...release(version, assets) }), {
        current: '0.1.3',
        platform,
        arch
      })
    expect((await from('darwin', 'arm64')).download).toMatchObject({ name: 'Meerkat-0.2.0-arm64.dmg' })
    expect((await from('darwin', 'x64')).download).toMatchObject({ name: 'Meerkat-0.2.0-x64.dmg' })
    expect((await from('win32', 'x64')).download).toMatchObject({
      name: 'Meerkat-0.2.0-x64.exe',
      size: 136
    })
    expect((await from('win32', 'arm64')).download).toBeUndefined()
    expect((await from('linux', 'x64')).download).toBeUndefined()
  })

  it('未知版本或缺失资产时退回 Release 页，不猜安装包', () => {
    expect(pickReleaseAsset(assets, 'darwin', undefined)).toBeUndefined()
    expect(pickReleaseAsset(assets, 'win32', 'arm64')).toBeUndefined()
    expect(pickReleaseAsset([], 'darwin', 'arm64')).toBeUndefined()
  })

  it('升级完成后重新计算 hasUpdate，不让旧缓存继续提示同一版本', async () => {
    const before = await checkForUpdate(respond({ ...release(version, assets) }), {
      current: '0.1.3',
      platform: 'darwin',
      arch: 'arm64'
    })
    expect(before.hasUpdate).toBe(true)
    const after = recheckUpdateForVersion(before, '0.2.0')
    expect(after).toMatchObject({ current: '0.2.0', hasUpdate: false, latest: version })
    expect(before.hasUpdate).toBe(true)
    expect(recheckUpdateForVersion({ ...before, ok: false, error: 'offline' }, '0.2.0')).toMatchObject({
      current: '0.2.0',
      hasUpdate: false
    })
  })

  it('成功 24 小时后再查，失败 1 小时后就可以重试', () => {
    const now = 100 * UPDATE_CHECK_INTERVAL_MS
    expect(isUpdateCheckDue(now, 0, 0)).toBe(true)
    expect(isUpdateCheckDue(now, now - UPDATE_CHECK_INTERVAL_MS + 1, now - UPDATE_CHECK_INTERVAL_MS + 1)).toBe(false)
    expect(isUpdateCheckDue(now, now - UPDATE_CHECK_INTERVAL_MS, now - UPDATE_CHECK_INTERVAL_MS)).toBe(true)
    expect(isUpdateCheckDue(now, now - 1000, now - UPDATE_CHECK_RETRY_MS)).toBe(false)
    expect(isUpdateCheckDue(now, now - UPDATE_CHECK_RETRY_MS, now - UPDATE_CHECK_INTERVAL_MS)).toBe(true)
    // A legacy success timestamp is missing: treat the recent attempt as a failure and retry sooner.
    expect(isUpdateCheckDue(now, now - UPDATE_CHECK_RETRY_MS, 0)).toBe(true)
  })
})
