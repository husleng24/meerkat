// Observe SQL and IPC at the edge of the real bundle. The shared launcher
// enforces the disposable profile and replaces the clock and external effects.
const { ipcMain, clipboard } = require('electron')
const Database = require('better-sqlite3')
const audit = global.selectionAudit = { queries: 0, writes: 0, clipboard: 0, mail: 0, channels: [], holding: false, leaks: 0 }
function sql(text) {
  if (/^\s*SELECT\b/i.test(text)) audit.queries++
  if (/^\s*(INSERT|REPLACE|UPDATE|DELETE|CREATE|DROP|ALTER)\b/i.test(text)) audit.writes++
}
require.cache[require.resolve('better-sqlite3')].exports = new Proxy(Database, {
  construct(target, [name, options]) {
    return new target(name, { ...options, verbose: sql })
  }
})
for (const method of ['writeText', 'write', 'writeImage', 'writeHTML', 'clear']) {
  clipboard[method] = () => { audit.clipboard++ }
}
require('nodemailer').createTransport = () => {
  audit.mail++
  throw Error('验收期间禁用邮件投递')
}

const register = ipcMain.handle.bind(ipcMain)
ipcMain.handle = (channel, run) => register(channel, async (...args) => {
  if (global.monitorReplay) audit.channels.push(channel)
  const result = await run(...args)
  if (channel.startsWith('selectionReplay:') && /合成私密|异域私密材料|其他主题私密来源/.test(JSON.stringify(result))) {
    audit.leaks++
  }
  if (global.holdNext === channel) {
    global.holdNext = null
    audit.holding = true
    await new Promise(resolve => { global.releaseResponse = resolve })
    audit.holding = false
  }
  if (global.rejectNext === channel) {
    global.rejectNext = null
    throw Error('模拟通信中断')
  }
  return result
})
require('../check-history/desktop.cjs')
