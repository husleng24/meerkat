/**
 * Check GitHub for a newer Release and pick the installer for this device.
 *
 * The app only guides the download; installation stays with the user. macOS
 * builds are signed and notarized, while the Windows builds are still unsigned.
 * Failures stay silent in the background: api.github.com is unreliable in
 * mainland China and should not interrupt startup.
 */
import { isNewerVersion } from '../app/version'

export interface ReleaseAsset {
  name: string
  url: string
  size?: number
}

export interface ReleaseInfo {
  tag: string
  url: string
  publishedAt?: string
  notes?: string
  assets: ReleaseAsset[]
}

export interface UpdateCheckResult {
  ok: boolean
  current: string
  latest?: string
  hasUpdate: boolean
  url?: string
  publishedAt?: string
  /** Release notes (changelog), shown in the banner and Settings. */
  notes?: string
  /** The matching installer for this platform/architecture, when the release has one. */
  download?: ReleaseAsset
  /** Failure reason, shown only for manual checks. */
  error?: string
}

export interface FetchResponseLike {
  ok: boolean
  status: number
  json(): Promise<unknown>
}

export type FetchLike = (
  url: string,
  init: { headers: Record<string, string>; signal?: AbortSignal }
) => Promise<FetchResponseLike>

export const UPDATE_CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000
export const UPDATE_CHECK_RETRY_MS = 60 * 60 * 1000

const DEFAULT_REPO = 'husleng24/meerkat'

function parseAssets(raw: unknown): ReleaseAsset[] {
  if (!Array.isArray(raw)) return []
  const assets: ReleaseAsset[] = []
  for (const value of raw) {
    if (typeof value !== 'object' || value === null) continue
    const r = value as Record<string, unknown>
    const name = typeof r['name'] === 'string' ? r['name'] : ''
    const url = typeof r['browser_download_url'] === 'string' ? r['browser_download_url'] : ''
    if (!name || !url) continue
    assets.push({
      name,
      url,
      ...(typeof r['size'] === 'number' && Number.isFinite(r['size']) ? { size: r['size'] } : {})
    })
  }
  return assets
}

function parseRelease(raw: unknown): ReleaseInfo | null {
  if (typeof raw !== 'object' || raw === null) return null
  const r = raw as Record<string, unknown>
  const tag = typeof r['tag_name'] === 'string' ? r['tag_name'] : ''
  const url = typeof r['html_url'] === 'string' ? r['html_url'] : ''
  if (!tag || !url) return null
  // Drafts and prereleases never prompt: /releases/latest already excludes them.
  if (r['draft'] === true || r['prerelease'] === true) return null
  return {
    tag,
    url,
    ...(typeof r['published_at'] === 'string' ? { publishedAt: r['published_at'] } : {}),
    ...(typeof r['body'] === 'string' ? { notes: r['body'].slice(0, 4000) } : {}),
    assets: parseAssets(r['assets'])
  }
}

/** Pick the installer users would expect from the current device. */
export function pickReleaseAsset(
  assets: readonly ReleaseAsset[],
  platform: string | undefined,
  arch: string | undefined
): ReleaseAsset | undefined {
  if (platform === 'darwin') {
    const suffix = arch === 'arm64' ? '-arm64.dmg' : arch === 'x64' ? '-x64.dmg' : undefined
    return suffix ? assets.find((asset) => asset.name.toLowerCase().endsWith(suffix)) : undefined
  }
  if (platform === 'win32' && arch === 'x64') {
    return assets.find((asset) => {
      const name = asset.name.toLowerCase()
      return name.endsWith('-x64.exe') && !name.includes('portable')
    })
  }
  return undefined
}

/** Recompute update state against the installed version, e.g. after an upgrade. */
export function recheckUpdateForVersion(result: UpdateCheckResult, current: string): UpdateCheckResult {
  if (!result.ok || !result.latest) return { ...result, current, hasUpdate: false }
  return { ...result, current, hasUpdate: isNewerVersion(result.latest, current) }
}

/**
 * A successful check suppresses automatic checks for 24 hours. An attempt that
 * failed (including a manual one) leaves only a one-hour retry cooldown.
 */
export function isUpdateCheckDue(now: number, lastAttemptAt: number, lastSuccessAt: number): boolean {
  if (!lastAttemptAt) return true
  const interval = lastSuccessAt >= lastAttemptAt ? UPDATE_CHECK_INTERVAL_MS : UPDATE_CHECK_RETRY_MS
  return now - lastAttemptAt >= interval
}

export async function fetchLatestRelease(
  fetchImpl: FetchLike,
  opts: { repo?: string; timeoutMs?: number } = {}
): Promise<{ ok: true; release: ReleaseInfo } | { ok: false; error: string }> {
  const repo = opts.repo ?? DEFAULT_REPO
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? 8000)
  try {
    const res = await fetchImpl(`https://api.github.com/repos/${repo}/releases/latest`, {
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': 'Meerkat-update-check',
        'X-GitHub-Api-Version': '2022-11-28'
      },
      signal: controller.signal
    })
    if (res.status === 404) return { ok: false, error: '找不到 Release（仓库可能未公开，或还没有已发布版本）' }
    if (res.status === 403) return { ok: false, error: 'GitHub API 限流，请稍后再试' }
    if (!res.ok) return { ok: false, error: `GitHub 返回 ${res.status}` }
    const release = parseRelease(await res.json())
    return release ? { ok: true, release } : { ok: false, error: 'Release 数据无法解析' }
  } catch (e) {
    const msg = e instanceof Error && e.name === 'AbortError' ? '检查超时' : '无法访问 GitHub'
    return { ok: false, error: msg }
  } finally {
    clearTimeout(timer)
  }
}

export async function checkForUpdate(
  fetchImpl: FetchLike,
  opts: {
    current: string
    repo?: string
    timeoutMs?: number
    platform?: string
    arch?: string
  } = { current: '0.0.0' }
): Promise<UpdateCheckResult> {
  const r = await fetchLatestRelease(fetchImpl, opts)
  if (!r.ok) return { ok: false, current: opts.current, hasUpdate: false, error: r.error }
  const hasUpdate = isNewerVersion(r.release.tag, opts.current)
  const download = hasUpdate ? pickReleaseAsset(r.release.assets, opts.platform, opts.arch) : undefined
  return {
    ok: true,
    current: opts.current,
    latest: r.release.tag,
    hasUpdate,
    url: r.release.url,
    ...(r.release.publishedAt ? { publishedAt: r.release.publishedAt } : {}),
    ...(r.release.notes ? { notes: r.release.notes } : {}),
    ...(download ? { download } : {})
  }
}
