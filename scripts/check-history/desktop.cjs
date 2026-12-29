// Only the clock, source responses and system effects are replaced.
// Load the actual packaged entry bundle with a fresh isolated Electron profile.
const { app, net, Notification, safeStorage, shell, session } = require('electron')
const { basename } = require('node:path')

const home = process.env.TRIAL_HOME
if (!home || !basename(home).startsWith('meerkat-trial-') || home !== process.env.HOME ||
    home !== app.commandLine.getSwitchValue('user-data-dir')) throw Error('请使用隔离桌面验收启动器')
for (const key of ['home', 'temp', 'appData', 'userData', 'sessionData', 'documents', 'logs', 'crashDumps']) {
  app.setPath(key, home)
}
app.setAppPath(process.cwd())
app.setVersion(require('../../package.json').version)
app.setAsDefaultProtocolClient = () => false
app.getLoginItemSettings = () => ({ openAtLogin: false })
app.setLoginItemSettings = () => {}
const effects = global.effects = { notifications: 0, links: [], scans: [], blocked: 0, updateChecks: 0 }
// Always exercise in-app delivery, even when the test machine changes foreground windows.
Notification.isSupported = () => false
Notification.prototype.show = () => { effects.notifications++ }
global.linkOpened = Promise.withResolvers()
shell.openExternal = async url => { effects.links.push(url); global.linkOpened.resolve(url) }
function offline() { throw Error('验收期间禁用外部接口') }
Object.assign(safeStorage, { isEncryptionAvailable: () => false, encryptString: offline, decryptString: offline })
global.fetch = net.fetch = async url => {
  if (String(url) === 'https://api.github.com/repos/husleng24/meerkat/releases/latest') effects.updateChecks++
  effects.blocked++
  offline()
}
app.whenReady().then(() => {
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (_, reply) => {
    effects.blocked++
    reply({ cancel: true })
  })
})

let step = { at: Number(process.env.CHECK_TIME) }
global.setStep = next => { step = next }
Date.now = () => step.at
require('undici').fetch = async url => {
  const u = new URL(url)
  if (step.feed && u.href === step.feed.url) {
    effects.scans.push({ step: '首份简报', status: 200 })
    return new Response(step.feed.xml, { headers: { 'content-type': 'application/rss+xml' } })
  }
  const base = 'https://api.github.com/repos/' + step.repo + '/releases'
  const path = u.origin + u.pathname
  const list = path === base
  const history = step.missing && path === base + '/' + step.missing
  if (!step.repo || !(list || history)) { effects.blocked++; offline() }
  const next = u.searchParams.get('page') === '2'
  const failed = history || !step.rows || next
  effects.scans.push({ step: step.name, source: history ? '单条历史' : next ? '发布列表第二页' : '发布列表', status: failed ? 503 : 200 })
  if (failed) return new Response('合成私密 · 不可导出', { status: 503 })
  const headers = step.missing === 'page' ? { link: '<' + base + '?page=2>; rel="next"' } : {}
  return Response.json(step.rows, { headers })
}
require('../../out/main/index.js')
