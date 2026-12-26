// This process never loads the normal app entry, scheduler, login or notification setup.
const { app, BrowserWindow, ipcMain, session, Menu } = require('electron')
const { mkdirSync } = require('node:fs')
const { join, basename } = require('node:path')
const { pathToFileURL } = require('node:url')
const { TRIAL_HOME: home, TRIAL_MODE: mode, TRIAL_TASK: task } = process.env
// Only a separate host-side regression run can exercise the old decision form.
const verifyReview = mode === 'C' && process.env.TRIAL_VERIFY_REVIEW === '1'

if (!home || !basename(home).startsWith('meerkat-trial-') || home !== process.env.HOME ||
    home !== app.commandLine.getSwitchValue('user-data-dir') || !['B', 'C'].includes(mode)) {
  throw new Error('必须由试用启动器创建独立档案')
}
for (const key of ['home', 'appData', 'temp', 'userData', 'sessionData', 'crashDumps', 'logs']) app.setPath(key, home)
app.setAppPath(process.cwd())

// Filter at registration so a newly added production handler defaults to unavailable.
function trialIpc(registerIpc) {
  const allowed = new Set(['stories:list', 'stories:history', 'stories:pendingPage', 'stories:markRead',
    'stories:productHistory', 'stories:searchEvidence', 'stories:previewEvidence'])
  if (mode === 'C') {
    allowed.add('stories:recheck')
    allowed.add('stories:reviewProduct')
  }
  const handle = ipcMain.handle
  try {
    ipcMain.handle = (channel, fn) => {
      if (!allowed.has(channel)) return
      if (channel === 'stories:reviewProduct' && !verifyReview) {
        handle.call(ipcMain, channel, (event, input) => input?.preference
          ? fn(event, input) : { ok: false, error: '作答期间只能设置条件' })
      } else handle.call(ipcMain, channel, fn)
    }
    registerIpc()
  } finally {
    ipcMain.handle = handle
  }
  ipcMain.handle('run:now', () => ({ ok: false, error: '离线试用仅限本题截止时的三条材料' }))
}

app.whenReady().then(async () => {
  const ses = session.defaultSession
  ses.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false))
  ses.setPermissionCheckHandler(() => false)
  const assets = pathToFileURL(join(home, 'view')).href + '/'
  ses.webRequest.onBeforeRequest(({ url }, callback) => callback({ cancel: !url.startsWith(assets) }))
  Menu.setApplicationMenu(null)

  require('tsx/cjs')
  const card = require('./cards.ts').taskCard(task)
  const now = Date.now
  const offset = card.cutoff - now()
  Date.now = () => now() + offset
  const { initStore, registerIpc, closeStore } = require('../../src/main/ipc.ts')
  // Fail closed if this folder has already been used, even after an interrupted run.
  const database = join(home, 'trial')
  mkdirSync(database)
  const store = initStore(join(database, 'trial.db'))
  app.once('will-quit', closeStore)
  require('./seed.ts').prepareTrial(store, card)
  trialIpc(registerIpc)

  const win = new BrowserWindow({
    width: 1050, height: 870, minWidth: 720, minHeight: 520,
    webPreferences: {
      preload: join(process.cwd(), 'out/preload/index.js'), sandbox: true, nodeIntegration: false,
      contextIsolation: true, spellcheck: false, devTools: false
    }
  })
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', event => event.preventDefault())
  win.webContents.on('before-input-event', (event, input) => {
    if (((input.control || input.meta) && ['KeyC', 'KeyX', 'KeyV', 'Insert'].includes(input.code)) ||
      (input.shift && ['Insert', 'Delete'].includes(input.code))) event.preventDefault()
  })
  win.once('closed', () => app.quit())
  await win.loadFile(join(home, 'view/index.html'), { hash: encodeURIComponent(JSON.stringify({ mode, card, verifyReview })) })
}).catch(() => {
  console.error('无法准备试用。请确认已构建当前预加载脚本，并在隔离副本中为 Electron 安装原生依赖。')
  app.exit(1)
})
