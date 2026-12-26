// Host-only launcher. A never starts Electron. Every B/C invocation owns a new disposable home.
const { spawn } = require('node:child_process')
const { existsSync, mkdtempSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join, resolve } = require('node:path')
const { once } = require('node:events')

const root = resolve(__dirname, '../..')

function developmentElectron() {
  const dist = process.env.ELECTRON_OVERRIDE_DIST_PATH || join(root, 'node_modules/electron/dist')
  const mac = process.platform === 'darwin'
  const base = mac ? join(dist, 'Electron.app/Contents') : dist
  const bin = join(base, mac ? 'MacOS/Electron' : process.platform === 'win32' ? 'electron.exe' : 'electron')
  if (!existsSync(bin) || !existsSync(join(base, mac ? 'Resources' : 'resources', 'default_app.asar'))) {
    throw new Error('请安装开发版 Electron，或指定 ELECTRON_OVERRIDE_DIST_PATH。不可使用已打包应用。')
  }
  if (!existsSync(join(root, 'out/preload/index.js'))) throw new Error('请先运行 pnpm build')
  return bin
}

function profile() {
  const home = mkdtempSync(join(tmpdir(), 'meerkat-trial-'))
  const env = { HOME: home, TMPDIR: home, TEMP: home, TMP: home, USERPROFILE: home, APPDATA: home,
    LOCALAPPDATA: home, XDG_CACHE_HOME: home, XDG_CONFIG_HOME: home, XDG_DATA_HOME: home, TRIAL_HOME: home }
  for (const key of ['PATH', 'SystemRoot', 'WINDIR', 'LANG', 'DISPLAY', 'WAYLAND_DISPLAY', 'XDG_RUNTIME_DIR']) {
    if (process.env[key]) env[key] = process.env[key]
  }
  return { home, env, dispose: () => rmSync(home, { recursive: true, force: true, maxRetries: 4 }) }
}

async function prepare(mode, task) {
  if (!['B', 'C'].includes(mode) || !['甲', '乙', '丙'].includes(task)) throw new Error('请指定方式 B/C 和题目甲/乙/丙')
  const executablePath = developmentElectron()
  const { home, env, dispose } = profile()
  try {
    const { build } = await import('vite')
    const { default: react } = await import('@vitejs/plugin-react')
    const { default: tailwind } = await import('@tailwindcss/vite')
    await build({
      root: __dirname, configFile: false, envFile: false, publicDir: false, base: './',
      cacheDir: join(home, 'cache'), logLevel: 'error', plugins: [react(), tailwind()],
      build: { outDir: join(home, 'view'), emptyOutDir: false }
    })
    return {
      home, dispose,
      options: {
        executablePath, cwd: root, env: { ...env, TRIAL_MODE: mode, TRIAL_TASK: task },
        args: [join(__dirname, 'desktop.cjs'), '--user-data-dir=' + home, '--use-mock-keychain',
          '--password-store=basic', '--disable-background-networking', '--disable-component-update',
          '--disable-sync', '--host-resolver-rules=MAP * ~NOTFOUND']
      }
    }
  } catch (error) {
    dispose()
    throw error
  }
}

async function run(mode, task) {
  if (mode === 'A') {
    require('tsx/cjs')
    const { handout, taskCard } = require('./cards.ts')
    console.log(handout(taskCard(task)))
    return
  }
  const { options, dispose } = await prepare(mode, task)
  try {
    const { executablePath, args, cwd, env } = options
    const child = spawn(executablePath, args, { cwd, env, stdio: 'inherit' })
    const interrupt = () => child.kill('SIGTERM')
    process.once('SIGINT', interrupt)
    process.once('SIGTERM', interrupt)
    const [status] = await once(child, 'exit')
    process.exitCode = status ?? 1
  } finally {
    dispose()
  }
}

module.exports = { prepare, profile, developmentElectron }
if (require.main === module) run(...process.argv.slice(2)).catch(error => {
  console.error(error.message)
  process.exitCode = 1
})
