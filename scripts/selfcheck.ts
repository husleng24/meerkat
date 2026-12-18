/** Verify resources and storage even when Electron cannot start. */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { withProbeStore } from '../src/adapters/store-sqlite/selfcheck'
import { runSelfCheck } from '../src/app/selfcheck'

const root = resolve(process.argv[2] ?? join(__dirname, '..'))
const isPackagedLayout = existsSync(join(root, 'resources', 'resources', 'sources.json'))

const resourceDir = isPackagedLayout ? join(root, 'resources', 'resources') : join(root, 'resources')
const brandDir = isPackagedLayout ? join(root, 'resources', 'brand') : join(root, 'brand')

/** Read the PNG dimensions without loading Electron. */
function pngInfo(path: string): { ok: boolean; width?: number; height?: number; error?: string } {
  try {
    const buf = readFileSync(path)
    if (buf.length < 24) return { ok: false, error: '文件过小' }
    const sig = [0x89, 0x50, 0x4e, 0x47]
    for (let i = 0; i < 4; i += 1) if (buf[i] !== sig[i]) return { ok: false, error: '不是 PNG' }
    const width = buf.readUInt32BE(16)
    const height = buf.readUInt32BE(20)
    if (width === 0 || height === 0) return { ok: false, error: '尺寸为 0' }
    return { ok: true, width, height }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

const result = runSelfCheck({
  appVersion: '0.0.1 (selfcheck)',
  versions: { node: process.versions.node, modules: process.versions.modules },
  withProbeStore: (probe) => withProbeStore(tmpdir(), probe),
  readResource: (rel) => {
    const p = join(resourceDir, rel)
    return existsSync(p) ? readFileSync(p, 'utf8') : undefined
  },
  resourceDirLabel: `${resourceDir}${isPackagedLayout ? '（打包布局）' : '（开发布局）'}`,
  brandFile: (file) => {
    const p = join(brandDir, file)
    return existsSync(p) ? p : undefined
  },
  imageInfo: pngInfo,
  now: Date.now()
})

for (const c of result.checks) {
  console.log(`${c.ok ? '[ OK ]' : '[FAIL]'} ${c.name} — ${c.detail}`)
}
console.log(`\n${result.ok ? '全部通过' : '存在失败项'}（${result.checks.filter((c) => c.ok).length}/${result.checks.length}）`)

const reportPath = join(homedir(), 'Documents', 'Meerkat', '自检报告-纯Node.txt')
try {
  mkdirSync(join(homedir(), 'Documents', 'Meerkat'), { recursive: true })
  writeFileSync(reportPath, result.lines.join('\n'), 'utf8')
  console.log(`报告：${reportPath}`)
} catch {
  console.log('报告写入失败（不影响结论）')
}

process.exit(result.ok ? 0 : 1)
