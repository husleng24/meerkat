import { app, BrowserWindow, dialog, Menu, nativeImage, screen, shell } from 'electron'
import { join } from 'node:path'
import { databaseFailureReason } from '../adapters/store-sqlite/db'
import { checkUpdatesInBackground, closeStore, dailyDeps, getStore, initStore, registerIpc } from './ipc'
import { Scheduler } from './scheduler'
import { runDaily } from './daily'
import { installCrashHandlers, log } from './log'
import { runElectronSelfCheck } from './selfcheck'
import { checkDistribution } from './package-check'
import { apply as applyAutoLaunch } from './autolaunch'
import { brandPath } from './paths'
import { stopShare } from './share'
import { handleAuthCallback } from './auth'
import { UPDATE_CHECK_RETRY_MS } from './update-check'

const isDev = !app.isPackaged

// 名字影响通知、关于面板与调试时的辨识度；macOS 菜单栏那一位由 .app 的
// Info.plist 决定，运行时代码改不了（见下方 Dock 图标的处理）
app.setName('Meerkat')

// Windows 上必须显式设置 AppUserModelID，否则 toast 通知不可用
// （打包版由快捷方式带上，开发态/便携版必须自己设）
if (process.platform === 'win32') app.setAppUserModelId('com.meerkat.daily')

app.on('open-url', (event, url) => {
  if (!url.startsWith('meerkat://auth/')) return
  event.preventDefault()
  void processAuthUrl(url)
})

let mainWindow: BrowserWindow | null = null
let scheduler: Scheduler | null = null
let updateTimer: ReturnType<typeof setInterval> | null = null
let quitting = false
let pendingAuthUrl: string | null = null

function kickUpdateCheck(): void {
  void checkUpdatesInBackground().catch((e) => {
    log('warn', `检查更新失败：${e instanceof Error ? e.message : String(e)}`)
  })
}

function authUrlOf(args: string[]): string | undefined {
  return args.find((a) => a.startsWith('meerkat://auth/'))
}

async function processAuthUrl(url: string): Promise<void> {
  const store = getStore()
  if (!store) {
    pendingAuthUrl = url
    return
  }
  const result = await handleAuthCallback(store, url)
  mainWindow?.webContents.send('auth:changed', result)
  showWindow()
}

/** 自定义协议：GitHub OAuth / 邮箱确认都回到 meerkat://auth/callback。 */
function registerAuthProtocol(): void {
  try {
    if (process.defaultApp) {
      const appPath = process.argv[1]
      if (appPath) app.setAsDefaultProtocolClient('meerkat', process.execPath, [appPath])
    } else {
      app.setAsDefaultProtocolClient('meerkat')
    }
  } catch {
    /* 系统注册失败时仍保留回环回调作为后续兜底的空间 */
  }
}

/**
 * 深链：`Meerkat.exe --route=search/Gemini` 直接打开某个页面。
 * 返回**不带 #** 的 hash 片段——`loadFile` 的 hash 选项自己会加 #，
 * 多带一个会变成 `##settings`，路由就认不出来了。（踩过）
 */
function routeHash(): string {
  const arg = process.argv.find((a) => a.startsWith('--route='))
  if (!arg) return ''
  return arg.slice('--route='.length).replace(/^#+/, '')
}

function showWindow(): void {  if (!mainWindow) {
    createWindow()
    return
  }
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.show()
  mainWindow.focus()
  // A window shown again is a cheap, user-visible cue to retry a due check.
  kickUpdateCheck()
}

function createWindow(): void {
  // 按可用工作区收敛窗口尺寸：实测 175% 缩放的笔记本上逻辑分辨率只有 ~1045×653，
  // 直接开 1180 宽会超出屏幕，内容被挤压、空状态溢出右边界。
  const work = screen.getPrimaryDisplay().workAreaSize
  const width = Math.max(820, Math.min(1180, work.width - 80))
  const height = Math.max(560, Math.min(820, work.height - 60))

  mainWindow = new BrowserWindow({
    width,
    height,
    minWidth: 720,
    minHeight: 520,
    show: false,
    backgroundColor: '#F7F8FB',
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      contextIsolation: true,
      nodeIntegration: false
    }
  })

  mainWindow.once('ready-to-show', () => mainWindow?.show())

  // 外链一律走系统浏览器，不在应用内开新窗口
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url)
    return { action: 'deny' }
  })

  // 同窗口导航也要拦：setWindowOpenHandler 只管新窗口，
  // 一个忘了 target="_blank" 的 <a> 会把整个应用导航走（而且回不来）。
  mainWindow.webContents.on('will-navigate', (e, url) => {
    const dev = process.env['ELECTRON_RENDERER_URL']
    const own = url.startsWith('file://') || (dev !== undefined && url.startsWith(dev))
    if (own) return
    e.preventDefault()
    void shell.openExternal(url)
  })

  // 关窗 = 收进托盘，而不是退出。这是"无人值守"的前提
  mainWindow.on('close', (e) => {
    if (quitting) return
    e.preventDefault()
    mainWindow?.hide()
  })

  const hash = routeHash()
  if (isDev && process.env['ELECTRON_RENDERER_URL']) {
    void mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'] + (hash ? `#${hash}` : ''))
  } else {
    void mainWindow.loadFile(join(__dirname, '../renderer/index.html'), hash ? { hash } : {})
  }

  mainWindow.on('closed', () => {
    mainWindow = null
  })
}

/**
 * 自检模式：`Meerkat --verify`
 * 不开窗口、不进 Chromium 初始化，只验证数据层与资源。
 * 这样"应用能不能工作"和"窗口能不能显示"可以分开诊断——
 * 前者出问题是我能修的，后者出问题才需要真机排查。
 */
function runVerifyMode(): void {
  const { checks, ok, reportPath } = runElectronSelfCheck()
  for (const c of checks) console.log(`${c.ok ? '[ OK ]' : '[FAIL]'} ${c.name} — ${c.detail}`)
  console.log(`\n${ok ? '全部通过' : '存在失败项'}｜报告：${reportPath}`)
  app.exit(ok ? 0 : 1)
}

if (process.argv.includes('--verify-packaged')) {
  app.exit(checkDistribution(app.isPackaged, app.getVersion()))
} else if (process.argv.includes('--verify')) {
  runVerifyMode()
} else {
  registerAuthProtocol()
  // 单实例：第二次启动只唤起已有窗口
  const gotLock = app.requestSingleInstanceLock()
  if (!gotLock) {
    app.quit()
  } else {
    app.on('second-instance', (_event, argv) => {
      const url = authUrlOf(argv)
      if (url) void processAuthUrl(url)
      else showWindow()
    })

    // 默认菜单（File/Edit/View…）对这个应用没有意义，去掉
    Menu.setApplicationMenu(null)

    installCrashHandlers()
    log('info', `启动 Meerkat ${app.getVersion()} / Electron ${process.versions.electron}`)

    void app.whenReady().then(() => {
      // 开发态跑的是 node_modules/electron 里的 Electron.app：Dock 图标默认是 Electron 的。
      // 打包后由 Info.plist + build/icon.icns 决定，这里只补开发态。
      if (process.platform === 'darwin' && isDev) {
        try {
          const icon = nativeImage.createFromPath(brandPath('icon-meerkat-512.png'))
          if (!icon.isEmpty()) app.dock?.setIcon(icon)
        } catch {
          /* 图标缺失不该阻止启动 */
        }
      }

      const dbPath = join(app.getPath('userData'), 'meerkat.db')
      let store
      try {
        store = initStore(dbPath)
      } catch (error) {
        closeStore()
        const reason = databaseFailureReason(error)
        log('error', `本地数据库启动失败。${reason}`)
        dialog.showMessageBoxSync({
          type: 'error',
          title: 'Meerkat',
          message: '无法打开本地数据',
          detail: [
            reason,
            `数据库位置\n${dbPath}`,
            '请先退出并保留整个数据目录。如需恢复，请将 meerkat.db 和同名的 -wal、-shm、-journal 文件一起移到别处，再从 meerkat.db.backups 复制升级前的 .db 文件，改名为 meerkat.db。恢复后仅保留副本当时的数据。'
          ].join('\n\n'),
          buttons: ['退出']
        })
        app.exit(1)
        return
      }
      registerIpc()

      createWindow()

      const launchAuth = authUrlOf(process.argv) ?? pendingAuthUrl
      pendingAuthUrl = null
      if (launchAuth) void processAuthUrl(launchAuth)

      scheduler = new Scheduler({
        store,
        runOnce: (topicId, signal, onPublished) =>
          runDaily(store, { ...dailyDeps(), onPublished }, { topicId, ...(signal ? { signal } : {}) }),
        getWindow: () => mainWindow,
        showWindow
      })
      scheduler.start()
      log('info', '托盘与定时任务已启动')

      // Check at startup, when a window reappears, and hourly while running.
      kickUpdateCheck()
      updateTimer = setInterval(kickUpdateCheck, UPDATE_CHECK_RETRY_MS)

      // 开机自启：默认开启，让「每天自动」在重启后依然成立
      const al = applyAutoLaunch(store)
      log(
        'info',
        al.supported
          ? `开机自启 ${al.enabled ? '已启用' : '未启用'}`
          : `开机自启不可用：${al.reason ?? '未知原因'}`
      )

      app.on('activate', () => {
        if (BrowserWindow.getAllWindows().length === 0) createWindow()
        else showWindow()
      })
    })

    // 托盘常驻：关掉所有窗口也不退出（macOS 本来就这样，Windows 需要显式处理）
    app.on('window-all-closed', () => {
      if (process.platform !== 'darwin' && quitting) app.quit()
    })

    app.on('before-quit', () => {
      log('info', '应用退出')
      quitting = true
      if (updateTimer) {
        clearInterval(updateTimer)
        updateTimer = null
      }
      scheduler?.stop()
      stopShare()
      closeStore()
    })
  }
}
