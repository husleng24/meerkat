// Run after the desktop build. Unit tests do not require a pre-existing out/.
const assert = require('node:assert/strict')
const { readFileSync, readdirSync } = require('node:fs')
const { join } = require('node:path')

const config = readFileSync('electron-builder.yml', 'utf8').replace(/\r/g, '').replace(/^#.*\n/gm, '')
assert.match(config, /^files:\n  - out\/\*\*\n  - package\.json\n+(?=\w)/m, '打包文件范围已改变，请重新核对隔离边界')
assert.match(config, /^extraResources:\n  - from: resources\n    to: resources\n  - from: brand\n    to: brand\n    filter:\n      - icon-meerkat-\*\.png\n+(?=\w)/m,
  '额外资源只应包含运行资源和当前品牌图标，请核对打包范围')
assert.doesNotMatch(config, /^\s*extraFiles:|scripts\/experimental|docs\/verification/m)

const main = readFileSync('out/main/index.js', 'utf8')
assert.ok(main.includes('declaresAvailability(') && main.includes('skills? from MCP servers?'), '构建物缺少默认判断规则')
const files = ['package.json']
for (const folder of ['out', 'resources', 'brand']) {
  for (const entry of readdirSync(folder, { withFileTypes: true, recursive: true })) {
    if (!entry.isDirectory()) files.push(join(entry.parentPath, entry.name))
  }
}
// Include a literal predicate fragment in case a bundler renames functions.
const markers = ['mcpAvailability', 'mcp-availability', 'candidate.patch', 'scripts/experimental',
  'provided|supplied|exposed|published|offered|served|delivered|distributed|hosted', '正式发布时间尚未证实，请核对原文。']
for (const file of files) {
  const bytes = readFileSync(file)
  for (const marker of markers) {
    assert.ok(!file.includes(marker) && !bytes.includes(marker), '打包输入含实验规则或入口 · ' + file)
  }
}
console.log('已核对默认规则和桌面打包范围，未检出实验规则或入口 · ' + files.length + ' 个文件')
