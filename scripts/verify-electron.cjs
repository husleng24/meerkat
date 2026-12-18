const path = require('node:path')
const { app, nativeImage } = require('electron')

if (!app || !process.versions.electron) {
  console.error('请通过 pnpm verify:electron 在 Electron 主进程中运行')
  process.exit(1)
}

const icon = nativeImage.createFromPath(path.join(__dirname, '../brand/icon-meerkat-head-32.png'))
if (icon.isEmpty()) {
  console.error('Electron 无法读取应用图标')
  process.exit(1)
}

console.log(`Electron ${process.versions.electron} 主进程自检通过，原生模块 ABI ${process.versions.modules}`)
process.exit(0)
