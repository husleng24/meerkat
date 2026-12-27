# 首次检查与无提醒复查验收

2026-12-26 · [Goal 原文](../../NEXT-GOAL.md) · [桌面前后对照](desktop/README.md) · [离线抽查与手算](audit/README.md) · [旧库升级结果](upgrade.txt)

**11 项可执行工程验收通过，用户价值待验证。** 在一次合成的 Claude Code 跟踪中，周一开启后检查失败，重试时只看到旧版。到周末一共查了 8 次，3 次有缺口，产生 4 次提醒。5 条进展全读完后，周一重启仍能找到上周的 503、撤回和新增。只查过旧版的另一主题才进入无提醒抽样。

![上一周的八次检查和展开的来源故障](desktop/after/history-narrow.png)

| 结论维度 | 这次证明了什么 | 仍需验证 |
| --- | --- | --- |
| 工程 | 150 个测试文件，1,752 项通过。类型检查、构建、迁移、应用自检、桌面与离线复算通过 | 使用开发版和隔离数据。未打包或发布 |
| 提醒可靠性 | [56 例生产采集回放](../../../tests/product-recheck-collect.test.ts)应报 50/50，误报 0/6，重复 0/56。桌面区分进展、合并提醒、投递请求和已看 | 真实来源可用性、未收录发布、实际系统送达和真人漏报率未知。条件识别的 B3 候选仍未达标 |
| 平台 | macOS 27.3 Apple Silicon，arm64 真实桌面。arm64 与 Rosetta x64 开发版的 SQLite、主进程和应用自检均通过 | 缺少原生 Intel 和 Windows 安装版、便携版实机。未检验真实剪贴板粘贴、系统权限或实际通知 |
| 真人价值 | 主持人可离线抽样、保留待核、复算合成结论。手查从 2/2 降至 1/2，同时漏报从 0/2 升至 1/2，正确报告「漏报增加」 | 未招募。真人任务、有效首查、效率、条件增益、手查、独立核实及跨周复用均待验证。合成数据不计入真人分母 |

## G · 首次检查

| 项目与状态 | 输入及预期 | 实测与证据 | 限制 |
| --- | --- | --- | --- |
| G0 通过 | 空档案开启、另一主题先采集、完整检查后 503 再恢复重启。保留前后可读状态 | [v37 的 24 个检查点](desktop/before/flow.json)与[v38 对照](desktop/after/flow.json)的订阅、观察、检查边界、待看、进展和提醒按步相同。原版正确隔离主题，但只留最近状态，重启后无从核实上周哪天失败。新版另有 3 个回查点 | 固定时钟、模拟官方输入。基线有 5 张图，新版有 27 张 |
| G1 通过 | 两款产品分别从空档案预览、确认、主动检查、定位官方出处。覆盖重复、暂停、旧确认 | [Claude Code 开启](desktop/after/opened.png)与[Codex CLI 开启](desktop/after/codex-opened.png)预览无写入和请求，确认各增一项订阅，未触发采集。另一主题采过不代替本项。分别核对 347 与 0.179.0 的官方地址。[窗口测试](../../../tests/product-ui.test.tsx)与[IPC](../../../tests/ipc-handlers.test.ts)验证旧确认不误写、重复不重建且保留暂停 | 测试档案关闭定时任务。允许等待既有启用排程，未增加后台检查。真人解释范围并回查后，才能按手册记录 first |
| G2 通过 | 合法空结果、旧版、预发布、无正文、同批多版、晚发补丁、来源故障和两处中断。缺口不准当作已查全 | [逐批实测](desktop/README.md)中空列表、仅旧版、仅 alpha 均查全且不提醒。正式版无正文只确认版本。多版提醒 351，晚发补丁提醒 2.0.99。首次 503 无完整时间，历史回查失败同时报 352。第二页 503、正式时间待核、移除源均保留已核实边界。[生产流程测试](../../../tests/product-flow.test.ts)分别在采集后中断和跟踪后简报失败，再开均只提醒一次 | 官方响应均为模拟。仅见版本不能据此声称功能可用或兼容 |
| G3 通过 | 由结果与历史精确定位标签，回查、跨批复制、补写、撤回、重选，纯查阅零业务写入 | [当时记录](desktop/after/then.png)和[后续撤回](desktop/after/withdrawn.png)分列。九张业务表逐行相同。旧流程 5 次剪贴板替身调用含 1 次拒绝，重试成功。补写后旧选择失效。删除原观察再复用行号会显示缺失，不补入后来正文。[取证测试](../../../tests/public-evidence.test.ts)与[隐私导出](../../../tests/privacy-exports.test.ts)通过 | 浏览器打开与剪贴板为替身。没有实际访问第三方发布页。自动操作不计真人复用 |

**如何判定一次检查。** [批次核对](../../../src/app/product-check.ts)只接受本跟踪项、本批次匹配的官方源。来源覆盖 1/1 时仍可能[发布时间待核](desktop/after/order.png)。完整检查可以[没有版本](desktop/after/empty.png)，有出处也可以[没有正文](desktop/after/no-body-narrow.png)。三者与主持人核实的真人首查分别计量。

## H · 保留当时事实

| 项目与状态 | 输入及预期 | 实测与证据 | 限制 |
| --- | --- | --- | --- |
| H1 通过 | 两产品同发布编号、多主题、暂停、归档重建。五周每天模拟两批，超限、删除和缺行要可辨 | [历史测试](../../../tests/check-history.test.ts)中 70 批按周各 14 次，重开一致。追加 80 批后每项保留 128 行，早期周未知。中间缺行、丢末行再补查仍未知。删除跟踪项无孤儿事件。17 条只显示 16 条并提示缺 1。超 2,048 条当前观察时保留原节选，明示无法比较 | 每天两次用固定时钟模拟定时、手动的频率。高频启停或手查会缩短可回溯时间。原有发布观察独立保留 |
| H2 通过 | 同批一项写失败、另一项成功。旧批、同毫秒、重试、取消、切换主题、通知拒绝和无渠道不得重复推进 | [事务测试](../../../tests/check-history.test.ts)用真实 SQLite 触发器阻止历史插入，失败项检查边界、进展、评论和提醒同回滚。原批仅补 1 项、1 条评论。撤回加新增得到[2 条待看和 1 次提醒](desktop/after/combined.png)，[读完](desktop/after/read.png)后仍有提醒。同步拒绝、无渠道和异步失败均按原批记录。[渠道回归](../../../tests/story-delivery.test.ts)及[生产路径](../../../tests/product-flow.test.ts)通过 | 渠道只记录请求状态。若请求已发而状态写回失败，显示未知，不重复外发 |
| H3 通过 | 当地周一零点划周，覆盖跨年、夏令时、周中暂停、重开旧周、下周更正和停留至周一 | 实测 2026-12-28 至 2027-01-03、纽约 2027-03-08 起的夏令时周，周一零点归新周。跨周同批展示开始与实际观察时间。[上周 8 次检查](desktop/after/history.png)与[另一主题 6 天未检查](desktop/after/control.png)互不串用。[界面回归](../../../tests/check-history-ui.test.tsx)检查翻周、键盘、焦点、已读后保持展开 | 显示当前主题名和设备时区。抽查以预定时区为准。无检查记录不能推断关机、断网或无发布。北京时间七天周回顾不变 |
| H4 通过 | v0.2.2、1a2c7b3 分别生成 v37，验证备份、回滚、旧数据、新增检查和连续重开 | [脚本](../../../scripts/verify-review-upgrade.ts)与[结果](upgrade.txt)核对每库 1 条判断、1 条条件、2 次处置、1 已看、1 待看、发布观察和 2 条模拟交付。旧链接和手选原句均保留。迁移后两次重开全库摘要相同，备份一直 1 份，完整性正常、外键无异常。新检查可重启恢复 | 未使用个人库。升级时间仅能证明当时状态，不能算用户启停操作。旧周无从还原的检查标为未知 |

**迁移取舍。** 原有最近检查和最新扫描不能回答哪些批次没有进展。[v38](../../../src/adapters/store-sqlite/schema.ts)增加按项检查及启停记录、独立序号和最近扫描的实际发布标识。[仓储](../../../src/adapters/store-sqlite/checks.ts)保留同批唯一约束。每条检查至多 16 个引用，不另存整段原文、原始错误或个人条件。[按周读取](../../../src/app/check-history.ts)最多 128 行，至多 2,048 个引用，另读 2,049 条判断当前比较是否超限。每条节选最多 180 个 UTF-16 码元。截断范围、缺少原文与覆盖失败各自说明。

升级前两个脚本都把打开后的版本固定为 37。原升级脚本还要求全库无变化和没有备份。复现 `38 !== 37` 后拆分为三个时点。起点仍校验 v37 和副本一致，跨结构比旧业务字段、校验新增序号和唯一备份，v38 同结构连续重开再校验全库摘要及副本不变。模拟备份目录被占用，原库摘要不变，修复目录后升级成功。模拟表名冲突，迁移回滚，原库与 v37 备份可读。[旧桌面脚本](../../../scripts/verify-public-evidence.cjs)另用 `c6cfa37` 建库，保留原有处置、待看、交付逐行比较，追加备份与重启校验。摘要受每次建库的时间及随机标识影响，只在同次运行内比较。

## I · 独立复核与复算

| 项目与状态 | 输入及预期 | 实测与证据 | 限制 |
| --- | --- | --- | --- |
| I1 通过 | 上海当地 2027-01-04 至 01-11，不含终点。预定范围与种子，7 项中仅 01–04 可抽 | [手算与算法](audit/README.md)和[回归](../../../tests/trial-audit.test.ts)一致。候选 4，抽中 01。两次 503 和完全未查均可抽，已看、投递失败、整周暂停排除。32 个种子覆盖四项，乱序与重开不变。无候选或有未知均不出表，单项必选。拒绝重复项、未结束周和重复冻结 | 要求主持人事前固定种子与真实范围。核对摘要可以识别误改，不能证明事前承诺 |
| I2 通过 | 两个前期周、两个后期周。核实前待验证，补录后检查手查与漏报、旧评分和隐私边界 | [合成复算](audit/replay.sh)四周候选 4、6、6、6，抽中 01、04、06、01。三个人工字段初始均为空。移走库后按手算补录，[匿名汇总](audit/summary.json)报告漏报增加。缺周、手查未知、源缺失、口径变化或未独立核实均待验证。混合样本、错周与篡改拒绝。私密标记未进入公开复制、导出、日志、错误或汇总 | 原始核对材料和个人映射只在仓库外。不能自动判定独立核实、真人首查、手查或样本真实性 |
| I3 通过 | 真实 Electron 连续走开启、失败、恢复、查证、跨周及重启，再用同库验证已读提醒排除 | [完整桌面记录](desktop/README.md)用生产渲染、预加载、IPC、用例和 SQLite。三次会话共 27 个检查点。主项排除，对照主题唯一入选。Claude Code、Codex CLI 各触发 1 次外部打开替身和 1 次剪贴板替身。站内请求分别为 4、1，系统通知 0。复查时零新增采集或投递。检查了 1160 × 825、[720 × 520 长文](desktop/after/long-narrow.png)、键盘及焦点 | 替换时钟、外部来源与系统接口。模拟试用不能证明真人可以独立复核 |

### 复现过的失败

- 建立检查历史用例时新入口尚不存在。旧窗口同时提示等首查与检查有缺口。历史展开后改已看会丢失焦点，跨周停留也不会翻页。新旧界面和[相同输入](desktop/README.md)可对照。
- 最初检查投递异常时，失败渠道为空。另测通知能力查询抛错、系统先接受请求再报告失败。现在只允许同项同批从已请求系统通知更新为失败，不重发、不中断其他项。
- 暂停期间完成的旧观察在恢复后可能补入。用同一模拟时钟固定暂停与恢复，避免混用运行日和样例日期。先更正后撤回、丢末条后下周补查、观察行号复用也分别复现漏标、误入抽样、旧周误用新原文。已用单调序号、内容摘要与时间边界回归。
- v37 无检查表，直接读取会失败。只读抽查先判库版本，旧版范围单列未知。抽样报告不包含内部标识，保留官方发布标签。

### 回归基线

- 指定两组回归为 7 个文件 62 项、8 个文件 78 项。新增及交叉回归 6 个文件 157 项。均计入全量 1,752 项。类型检查和构建通过，Node 临时目录 11/11。两种 macOS 架构开发版的 SQLite 3.53.4、FTS5、中文检索和主进程均通过，应用自检各 12/12。Vite 提示未来默认配置加载器可能不支持现有写法。macOS 开发版退出时有沙箱扩展警告，退出码为 0。
- [九种对照组合](../evidence-trial/trial/matrix.json)本次复跑输出逐字节一致。三组 A 原材料，B、C 计时窗口仅个人条件及核对反馈不同。含中断重开和独立处置共 13 个桌面窗口。两份旧评分样例逐字节不变。第 15 天合成结果 4/6、4/6、3/6，第 90 天配对和复用判定不变。
- [B3 复算](../next/b3/README.md)与 v0.2.2 的 40 条生产默认结果逐条相同。默认正例 4/16、撤回 2/4、误判满足 0/24。候选为 5/16、1/4、0/24，前两项未达到 12/16 和 3/4。只复现原失败。桌面构建 116 个输入文件未检出实验入口或候选规则。

## 从独立副本复跑

**起点。** 开始时 `main` 与 `origin/main` 同为 `3760cb25aada4e1cebfb7287f3f41041153b3076`，工作区干净。相对 `1a2c7b391ea4e17a10250df0eb37625ba4c7632a` 只变更了四份文档。标签 `v0.2.2` 指向 `6b82257f616f09e4f0b94eee94458c91851c8438`。应用包版本仍为 0.2.2，结构由 v37 升至 v38。Node 24.21.0、pnpm 11.1.2、Vitest 5.0.5、React 19.3.1、better-sqlite3 13.0.3、Electron 44.11.3（Node 24.22.2、ABI 149）、Playwright Core 1.66.1。

以下步骤在同一终端依次执行。需要完整本地 Git 历史、标签、rsync 和桌面图形会话。第一段从仓库根目录开始，覆盖尚未提交的源码、测试、脚本和文档。若工作区另有变更，先检查复制范围。依赖安装可能需要网络。本机使用已缓存的依赖、开发版 Electron 与 Playwright Core。桌面验证不读取个人档案。

```sh
set -e
repo="$PWD"
work="$(mktemp -d)"
git status --short --branch
git rev-parse HEAD 'v0.2.2^{commit}'
git diff --name-status 1a2c7b3..3760cb2
git clone -q --no-hardlinks "$repo" "$work/app"
git ls-files -z --modified --others --exclude-standard -- src scripts tests docs PRODUCT.md DESIGN.md ARCHITECTURE.md | rsync -a --from0 --files-from=- ./ "$work/app/"
mkdir "$work/base"
git archive 3760cb25aada4e1cebfb7287f3f41041153b3076 | tar -xf - -C "$work/base"
rsync -a scripts/check-history "$work/base/scripts/"
cd "$work/app"
pnpm install --frozen-lockfile
pnpm exec vitest run tests/check-history.test.ts tests/check-history-ui.test.tsx tests/trial-audit.test.ts tests/public-evidence-ui.test.tsx tests/trial.test.ts tests/ipc-handlers.test.ts
pnpm exec vitest run tests/product-flow.test.ts tests/product-store.test.ts tests/product-fetch.test.ts tests/story-check.test.ts tests/story-delivery.test.ts tests/database-recovery.test.ts tests/database-startup.test.ts
pnpm exec vitest run tests/product-ui.test.tsx tests/watch-ui.test.tsx tests/public-evidence.test.ts tests/public-evidence-ui.test.tsx tests/privacy-exports.test.ts tests/trial-study.test.ts tests/trial-window.test.ts tests/product-recheck-collect.test.ts
pnpm exec tsx scripts/verify-review-upgrade.ts
sh docs/verification/next/b3/replay.sh
node scripts/trial/score.cjs --example > "$work/old.json"
cmp "$work/old.json" docs/verification/next/trial/score.json
node scripts/trial/score.cjs --study-example > "$work/study.json"
cmp "$work/study.json" docs/verification/evidence-trial/score/summary.json
pnpm test
pnpm typecheck
pnpm build
node scripts/experimental/verify-default.cjs
COREPACK_HOME="$HOME/.cache/node/corepack" HOME="$(mktemp -d)" pnpm verify:node
git diff --check
git status --short
```

**抽样与评分。** 第一组命令保留四份待核表，可在仓库外逐项查看。第二组脚本另建空目录，使用预先写下的四周合成结果补录、移走数据库、比对[匿名结果](audit/summary.json)，失败返回非零。具体字段及可比条件见[手册](../../TRIAL.md)。

```sh
cd "$work/app"
home="$work/example"
node scripts/trial/audit.cjs --example "$home"
for day in 2027-01-04 2027-01-11 2027-01-18 2027-01-25
do
  node scripts/trial/audit.cjs draw "$home" "$day"
done
node scripts/trial/score.cjs --audit "$home"
sh docs/verification/check-history/audit/replay.sh
```

**桌面、应用自检与全部对照。** 需要至少 1160 × 825 的可用内容区。若已有相应开发版，设置 `ELECTRON_OVERRIDE_DIST_PATH` 指向其 dist 目录。本机两架构均使用可直接加载的 SQLite 预编译模块。需要重建时仅在临时副本执行，保留能加载 SQLite 的 Node 验证环境。输出目录必须为新路径。

```sh
cd "$work/base"
pnpm install --frozen-lockfile
npm install --prefix "$work/tools" --no-audit --no-fund playwright-core@1.66.1
export NODE_PATH="$work/tools/node_modules"
for tree in base app
do
  cd "$work/$tree"
  if [ -z "${ELECTRON_OVERRIDE_DIST_PATH:-}" ]
  then
    pnpm exec install-electron
    pnpm rebuild:native
  fi
  pnpm build
done
cd "$work/app"
cat > verify-app.cjs <<'JS'
const { app } = require('electron')
app.setPath('userData', process.env.QA_DIR)
app.setPath('documents', process.env.QA_DIR)
app.setAppPath(__dirname)
app.setVersion(require('./package.json').version)
process.argv.push('--verify')
require('./out/main/index.js')
JS
export QA_DIR="$(mktemp -d)"
pnpm verify:sqlite
node -e "require('node:assert/strict').equal(require('./scripts/verify-result.json').ok, true)"
pnpm verify:electron
HOME="$QA_DIR" node scripts/run-electron.cjs verify-app.cjs > "$work/self.txt"
test "$(grep -c '^\[ OK \]' "$work/self.txt")" -eq 12
cd "$work/base"
node scripts/check-history/verify.cjs "$work/before" --baseline
cd "$work/app"
node scripts/check-history/verify.cjs "$work/after"
node - "$work/before/flow.json" "$work/after/flow.json" <<'JS'
const assert = require('node:assert/strict')
const before = require(process.argv[2]).steps.map(({ copies, ...row }) => row)
const result = require(process.argv[3])
const after = result.steps.filter(r => !r.name.startsWith('回查、') && !r.name.startsWith('跨周复查'))
  .map(({ copies, events, ...row }) => row)
assert.equal(before.length, 24)
assert.equal(result.steps.length, 27)
assert.deepEqual(after, before)
JS
node scripts/verify-public-evidence.cjs "$work/public" "$repo"
node scripts/trial/verify.cjs "$work/trial"
cmp "$work/trial/matrix.json" docs/verification/evidence-trial/trial/matrix.json
cd "$repo"
git diff --check
git status --short --branch
```

本机在两种架构的开发版 dist 下分别用新的 `QA_DIR` 执行 SQLite、主进程和应用自检。连续桌面脚本在 arm64 跑完。相同输入两次新版 `flow.json` 逐字节相同。对照时排除新增查阅步骤、复制次数和旧库没有的检查表行数，脚本另行断言这些变化。[桌面明细](desktop/README.md)包含时钟、网络拦截、系统替身、逐表比对及计数方法。

**独立复跑结果。** 从本报告提取以上三段命令，依赖使用本地缓存、已备好的 arm64 开发版和 Playwright Core。新副本全量 1,752 项、两版升级、构建和自检均通过。新旧桌面的两份 `flow.json`、两份旧评分、九组 `matrix.json` 与仓库留存结果逐字节一致。旧公开取证流程也与本轮前一次复跑输出一致。

## 后续建议

1. 让主持人无需查表或手编 JSON 就能交接抽中项。[后续 Goal](../../GOAL-TRIAL-HANDOFF.md)已完成[合成工程验收](../trial-handoff/README.md)。
2. 获得试用授权后，记录真人能否解释范围并回到官方出处。手查与漏报分别核对。第 15 天和第 90 天按[蓝图第七节](../../PRODUCT-BLUEPRINT.md)原门槛决定是否继续投入。
3. 在原生 Intel 与两种 Windows 成品上补做旧库、真实通知、剪贴板及恢复验收。按[发布要求](../../RELEASE.md)单独判断分发条件。
