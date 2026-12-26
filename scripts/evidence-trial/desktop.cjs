// Only the clock, external sources and OS effects are substituted.
// The normal main, preload, IPC and rendering bundles run unchanged.
const { app, net, Notification, safeStorage, shell, session } = require('electron')
const { readFileSync } = require('node:fs')
const { join, basename } = require('node:path')

const home = process.env.TRIAL_HOME
if (!home || !basename(home).startsWith('meerkat-trial-') || home !== process.env.HOME ||
    home !== app.commandLine.getSwitchValue('user-data-dir')) throw Error('请使用桌面验收启动器')
for (const key of ['home', 'temp', 'appData', 'userData', 'sessionData', 'documents', 'logs', 'crashDumps']) {
  app.setPath(key, home)
}
app.setAppPath(process.cwd())
app.setVersion(require('../../package.json').version)
app.setAsDefaultProtocolClient = () => false
app.getLoginItemSettings = () => ({ openAtLogin: false })
app.setLoginItemSettings = () => {}

const effects = global.effects = { notifications: 0, links: 0, scans: [], blocked: 0 }
Notification.prototype.show = () => { effects.notifications++ }
shell.openExternal = async () => { effects.links++ }
function offline() { throw new Error('验收期间禁用外部接口') }
Object.assign(safeStorage, { isEncryptionAvailable: () => false, encryptString: offline, decryptString: offline })
global.fetch = net.fetch = async () => { effects.blocked++; offline() }
app.whenReady().then(() => {
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (_, reply) => {
    effects.blocked++
    reply({ cancel: true })
  })
})

const records = JSON.parse(readFileSync(join(home, 'releases.json'), 'utf8'))
const clock = Date.now
let offset, phase
global.setPhase = next => {
  const index = ['start', 'gap', 'recovery', 'edit', 'correction', 'withdrawal', 'repeat'].indexOf(next)
  if (index === -1) throw Error('未知的模拟采集阶段')
  phase = next
  offset = Date.UTC(2026, 11, 19, 0, 31 + index * 2) - clock()
}
global.setPhase(process.env.CHECK_PHASE)
Date.now = () => clock() + offset
require('undici').fetch = async url => {
  const u = new URL(url)
  if (u.origin + u.pathname !== 'https://api.github.com/repos/anthropics/claude-code/releases') {
    effects.blocked++
    offline()
  }
  effects.scans.push(phase)
  if (phase === 'gap') return new Response('', { status: 503 })
  const rows = records.map(r => {
    const date = new Date(r.publishedAt).toISOString()
    const result = { id: Number(r.releaseId), tag_name: r.tag, name: r.title, body: r.summary, html_url: r.url,
      draft: false, prerelease: false, published_at: date, updated_at: date }
    if (r.tag === 'v2.1.349' && phase === 'edit') {
      result.body += ' See setup instructions.'
      result.updated_at = '2026-12-19T00:36:59Z'
    }
    if (r.tag === 'v2.1.349' && ['correction', 'withdrawal', 'repeat'].includes(phase)) {
      result.body = 'Correction: the original requirements were inaccurate.'
      result.updated_at = '2026-12-19T00:38:59Z'
    }
    if (r.tag === 'v2.1.353' && ['withdrawal', 'repeat'].includes(phase)) {
      result.body = 'This release has been withdrawn.'
      result.updated_at = '2026-12-19T00:40:59Z'
    }
    return result
  })
  return Response.json(rows)
}
require('../../out/main/index.js')
