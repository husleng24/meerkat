# 先核对和复制依据，再决定是否采用

2026-12-26 · [目标与验收条件](../../GOAL-EVIDENCE-TRIAL.md) · [桌面流程](desktop/README.md) · [九组试用](trial/README.md) · [离线复算](score/README.md)

**本地工程验收 11/11 通过。用户价值待验证。** 从「今日 → 查看跟踪 → 查找与复制依据」可以跨版本检索，选一至两条材料，核对出处和适用限制再复制。无需账号、模型、填写条件或保存决定。用同一份隔离档案复查，取证和重试均未改变条件、处置、待看或交付。验收后经授权提交并推送至 `main`（`1a2c7b3`），未修改版本号或发布。

| 维度 | 结论与边界 |
| --- | --- |
| 工程 | 147 个测试文件，1,714 项通过。类型检查、构建、旧库重开、Node 和本机 Electron 自检通过。实际操作桌面窗口，来源故障、更正、撤回、系统接口使用替身 |
| 自动判断 | [56 条采集回放](../../../tests/product-recheck-collect.test.ts)应提醒 50 条，命中 50，误报 0/6，重复 0/56。[B3 候选](../next/b3/README.md)仍未达标，未启用。提醒是否正确和能否读懂公告中的条件分开评价 |
| 对照有效性 | A 校验三份原始材料。B、C 六个窗口的题目、材料、查找、选取、输出和重试一致，C 仅增加个人条件及核对反馈。9/9 指准备就绪。未计第三方工具用时，未测真人行为 |
| 平台 | macOS 27.3 Apple Silicon 上验证 arm64 桌面流程和试用。arm64 与 Rosetta x64 均完成开发版自检。原生 Intel、Windows 安装版与便携版、真实系统通知送达、系统剪贴板实际粘贴均未验证。本轮未重新打包或检查成品签名、安装和 Gatekeeper |
| 真人价值 | 没有真人实机数据。第 15 天和第 90 天仅复算合成样例。不能据此判定个人条件有效、用户更快或值得扩大投入 |

## D · 独立取证

| 项目 | 输入与预期 | 实测与证据 | 未覆盖范围 |
| --- | --- | --- | --- |
| D0 通过 | 固定起点，用甲、乙、丙尝试只取需要的材料，保留原有处置 | [六窗基线与中断点](trial/before.json)及[旧桌面](desktop/baseline.png)。B 只有链接。C 手选 349 仍带 350、351，乙无法选无正文的正式版，丙手选 347 仍只复制 352、353。未保存处置。新路径甲乙各 4 步，丙双选 6 步，移除后再复制累计 8 步，详见[计数口径](trial/README.md) | 步数只覆盖取证，未计算真人节省的时间 |
| D1 通过 | 19 条发布、第二页长文、中英文关键词、空正文、无结果、检查缺口和过时响应，预期可定位且不会串产品 | [长文](desktop/long.png)在 1,735 字符的第 864 个字符处命中，附近否定与限制可见。每页 10 条，第二页 9 条。另以 17 条长文检验跨页去重与返回体量。[用例](../../../tests/public-evidence.test.ts)和[界面测试](../../../tests/public-evidence-ui.test.tsx)验证旧关键词能找到反证，迟到结果不覆盖新查询 | 主进程读取已采集历史。未对大规模档案做延迟承诺，本地未命中不能证明不支持 |
| D2 通过 | 单选 349、乙正式版、跨批对照 347 与 353 再移除，预期只复制所选内容 | [甲](trial/B甲.png)保留 opt-in beta 及套餐限制。[乙](trial/C乙.png)保留 0.179.0 正式记录和缺正文说明，两条 alpha 可查。[丙](trial/C丙-对照.png)分列概述与原句，移除后仅有 353 及适用范围提示。[原始输出](trial/matrix.json)逐字核对。清空不转整批，整批复制仍有独立入口 | 复制摘录保留原文连续片段，篇幅受限时标注回查。不能推导非交互模式或部署兼容性 |
| D3 通过 | 预览后改正文、撤回、更正、503、乱序、切产品、重复点击、拒写、伪造标识和私密标记。预期旧选择不可复用，纯取证无业务写入 | [IPC 校验](../../../tests/ipc-handlers.test.ts)、[隐私导出](../../../tests/privacy-exports.test.ts)、[补写及复核](../../../tests/decision-evidence.test.ts)和[连续记录](desktop/flow.json)。剪贴板替身 5 次调用，1 次按计划拒绝，4 次成功，参数均等于对应预览。复制与新增日志无私密标记，诊断和反馈过滤旧样本。缺口保留 08:30 完整检查时间，复制带缺口提示 | 以复制前最后一次本地核对为准，不在线查新。系统已接收的写入无法追回 |
| D4 通过 | 用上一轮代码建库，实体窗口从今日进入，查找、复制、更正、重新选取、撤回、重放、重启回查 | [桌面图文与复跑](desktop/README.md)含 1160 × 825 和 [720 × 520](desktop/narrow.png)。确认 Enter、Tab、空格、Esc 和焦点恢复。各段取证前后四表逐行相同，初始 1 条条件、2 次处置、4 条待看、2 条模拟交付。6 次模拟采集中只有更正和撤回各增加 1 条待看与 1 次站内提醒。重启待看 6 条，临时选择清空，[周回顾](desktop/weekly.png)保留旧依据 | 正式入口另阻断 1 次外部请求，未做全系统抓包。截图中的私密标记、长文与修订均为合成内容 |

**基线。** 起始分支 `main`，HEAD 和 origin/main 均为 `c6cc19234cf51ddfd0de192fb159c6218a63c07f`，工作区干净。相对已验收的 `c6cfa3731bddb00b9583330590e6b93f9c25182c` 仅四份目标、路线图与验收文档不同。包版本 0.2.2，库结构 v37。Node 24.21.0、pnpm 11.1.2、React 19.3.1、Vitest 5.0.5、better-sqlite3 13.0.3、Electron 44.11.3、Playwright Core 1.66.1。未改项目依赖或表结构。

**失败与复测。** 初次测试缺取证用例，IPC 报 `stories:searchEvidence` 未注册。桌面首次操作发现长文命中被滚动区遮挡，缩短上下文并定位高亮后，前后限定语可同时查看。后续测试又复现撤回句省略功能名导致旧词搜不到反证，以及同版切换命中时勾选与摘录不一致。现用失效前的记录查找并显示反证，用包含位置的摘要识别摘录。隐私测试中旧日志是刻意植入的导出样本，新增断言改为逐字比较取证前后的日志，保留原有导出断言。最终桌面与试用复跑的两份 JSON 和归档逐字节一致。

## E · 除个人条件外保持一致

| 项目 | 输入与预期 | 实测与证据 | 未覆盖范围 |
| --- | --- | --- | --- |
| E1 通过 | B、C 同题使用同一取证与作答方式，B 不可读写条件，两组计时期间不得保存处置 | 共用[生产取证组件](../../../src/renderer/src/components/PublicEvidence.tsx)与[作答区](../../../scripts/trial/view.tsx)。[主进程](../../../scripts/trial/desktop.cjs)未给 B 注册个人条件处理器。C 实填后，甲保留测试限制，乙仍需手工核实，丙的部署环境仍未知。两组均拒绝处置写入 | 主持人提示和条件配置、纠错用时须在实际试用记录 |
| E2 通过 | 三份 A 和六个 B/C 对照逐项比对版本、阶段、截止点、正文、出处、题面、选取与重试 | [九组输出](trial/matrix.json)与[验收脚本](../../../scripts/trial/verify.cjs)。三对窗口的取证操作和公开文字分别一致，拒写时保留意见和预览，重试各新增一次成功写入。纯取证前后均为 1 条待看、0 次处置和 0 条交付 | A 只交付可导入原工具的材料。没有代替真人操作其工具 |
| E3 通过 | 中断、重开、连续清理。独立于日常档案、联网、调度、通知、真实剪贴板和主持答案 | [运行记录](trial/verification.txt)覆盖 6 个对照窗、2 个中断及重开窗、5 个非计时处置回归窗。13 个独立档案各清理两次，未观察到外部请求。下题无查询、选取、答案、条件、处置和已读残留 | 未强杀整个主持启动器。极端中断时临时文件的处置见[手册](../../TRIAL.md) |

## F · 离线复算

以下结果**全部来自合成数据**。[手算表与边界](score/README.md) · [合成输入](../../../scripts/trial/study-example.json) · [匿名汇总](score/summary.json) · [测试](../../../tests/trial-study.test.ts)

| 项目 | 输入与预期 | 实测 | 风险与限制 |
| --- | --- | --- | --- |
| F1 通过 | 空白、合成和旧样例，首轮分配、缺失及异常可辨 | 6 名核心的 18 个位置中每个组合恰好两次，另列 2 名产品、2 名读者。空白表成绩为空。错序、缺位、重复编号、矛盾日期、混合样本、首查前的处置均拒绝。旧样例输出逐字节一致，错误与汇总未带入私密字段 | 主持人须确保样本类型和证据属实。真人原始文件只存仓库外 |
| F2 通过 | 第 15 天依次检查近期任务、B 更快且全对、已核实的 C 具体变化，门槛及各差一人 | 手算与程序同为 4/6、4/6、3/6。单项减一依次停在人群、合并阅读、个人条件。后项仍报告。喜欢、仅填写、仅省时或未经核实不计入 | 固定六人的分母不能用额外参与者补齐。未验证真实条件增益 |
| F3 通过 | 第 90 天分开检查配对降幅和正确性、跨周新证据复用、无提醒独立抽查 | B 对 A 降幅中位数 30%，配对双方均 4/4 全对。C 对 B 为 −6.25%。300 秒全对成功，301 秒失败，零耗时与缺题不进配对。略低于 30% 即使显示相同也不过线。复用 8/20 过线，8/19 待验证，7/20 未过线。手查 2/2 降到 1/2，漏报 0/2 升到 1/2，报告漏报增加 | 退出保留在到期分母，按当地自然周和首次处置去重。把至少 8 位到期核心参与者遇到事件作为机会下界，低于该数即使全员复用也达不到 8 人，复用和无提醒比较均待验证 |

复测补充了两个边界。对 100 → 6 秒及 100 → 134 秒，浮点降幅中位数可能小于 0.3，改为用各段秒数的十进制整数比例判定，恰达 30% 且增加极小配置时间后即低于门槛。未接触位置误填处置时，旧流程在统计前过滤了该位置，现先校验所有位置并明确报错。

## 回归与兼容性

- [v0.2.2 重开输出](upgrade.txt)由标签 `6b82257` 建库，连续重开两次，同次运行内全库摘要、结构版本、完整性和外键一致。核对了 1 条判断、1 条条件、2 次旧处置（有原句和仅链接各一次）、1 条待看和 2 条模拟交付（已接受和失败各一次）。再验证手选、拒绝重复提交、独立已看与新旧记录重启恢复。另用 `c6cfa37` 建立 D4 的 19 条历史库，原有手选和规则引用在周回顾中仍可分辨。
- [B3 复算](../next/b3/replay.sh)使用已公开的 40 条材料，只作回归。默认和 v0.2.2 的完整返回值、引文与判分一致，正例 4/16，撤回 2/4，误判满足 0/24。封存候选为 5/16、1/4、0/24，前两项低于 12/16 与 3/4，重现原失败。桌面构建输入 116 个文件均未检出实验规则或入口。没有重新训练、启用或重做盲测。
- 指定回归 8 个文件 43 项，补充回归 5 个文件 143 项，均包含在全量 1,714 项内。Node 临时目录自检 11/11。两种 macOS 架构的开发版 SQLite 均通过 WAL、FTS5、中文检索，SQLite 3.53.4，Electron ABI 149。主进程检查与应用自检分别通过，应用各 12/12。Vitest 提示未来 Vite 配置加载兼容性，macOS 开发版退出时出现沙箱扩展警告，两项进程均返回 0。

## 从独立副本复跑

需要完整本地 Git 历史和标签、Node 24、pnpm 11、rsync 和桌面图形会话。以下两段在同一终端依次运行。第一段从仓库根目录复制本轮源码与验证材料，也适用于本轮文件尚未提交的状态。本地改动如含无关文件，先核对复制范围。依赖准备可能联网，验证数据均在本地。需要复现旧版的六个窗口时，另按[基线步骤](trial/README.md)使用固定提交。

```sh
set -e
repo="$PWD"
work="$(mktemp -d)"
git clone -q --no-hardlinks "$repo" "$work/app"
git ls-files -z --modified --others --exclude-standard -- src scripts tests docs PRODUCT.md DESIGN.md ARCHITECTURE.md | rsync -a --from0 --files-from=- ./ "$work/app/"
cd "$work/app"
pnpm install --frozen-lockfile
pnpm exec vitest run tests/product-replay.test.ts tests/product-recheck-collect.test.ts tests/decision-evidence.test.ts tests/product-ui.test.tsx tests/review-page.test.tsx tests/privacy-exports.test.ts tests/trial.test.ts tests/trial-window.test.ts
pnpm exec vitest run tests/public-evidence.test.ts tests/public-evidence-ui.test.tsx tests/trial-study.test.ts tests/trial-conditions.test.tsx tests/ipc-handlers.test.ts
node scripts/trial/score.cjs --example > "$work/old.json"
cmp "$work/old.json" docs/verification/next/trial/score.json
node scripts/trial/score.cjs --template 合成 2027-01-04 2027-04-03 > "$work/blank.json"
node scripts/trial/score.cjs "$work/blank.json" > "$work/empty.json"
node scripts/trial/score.cjs --study-example > "$work/study.json"
cmp "$work/study.json" docs/verification/evidence-trial/score/summary.json
node scripts/trial/score.cjs scripts/trial/study-example.json > "$work/from-file.json"
cmp "$work/from-file.json" "$work/study.json"
pnpm exec tsx scripts/verify-review-upgrade.ts
sh docs/verification/next/b3/replay.sh
pnpm test
pnpm typecheck
pnpm build
node scripts/experimental/verify-default.cjs
COREPACK_HOME="$HOME/.cache/node/corepack" HOME="$(mktemp -d)" pnpm verify:node
git diff --check
git status --short
```

第二段只在临时副本准备开发版 Electron，保留日常 Node 依赖和个人目录。桌面截图需 1160 × 825 可用显示区域。已备好对应架构的开发版时，可设 `ELECTRON_OVERRIDE_DIST_PATH` 指向其 dist 目录，跳过下载。已有适配该架构的 SQLite 预编译模块时可直接验证。应用自检应报告 12 项通过。完整操作、截图和系统替身范围见[桌面记录](desktop/README.md)。

```sh
cd "$work/app"
pnpm exec install-electron
pnpm rebuild:native
pnpm build
pnpm verify:sqlite
node -e "require('node:assert/strict').equal(require('./scripts/verify-result.json').ok, true)"
pnpm verify:electron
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
HOME="$QA_DIR" node scripts/run-electron.cjs verify-app.cjs
npm install --prefix "$work/tools" --no-audit --no-fund playwright-core@1.66.1
NODE_PATH="$work/tools/node_modules" node scripts/verify-public-evidence.cjs "$work/desktop" "$repo"
NODE_PATH="$work/tools/node_modules" node scripts/trial/verify.cjs "$work/trial"
cmp "$work/trial/matrix.json" docs/verification/evidence-trial/trial/matrix.json
```

本机另在独立目录按锁文件离线安装依赖。使用已备好的对应架构运行时、原生预编译模块与 Playwright Core。切换为 x64 开发版后单独重复 SQLite、主进程和应用自检。Rosetta 结果只代表转译运行。临时副本只用于验收，运行日志、数据库和测试依赖不纳入版本库。

## 下一步建议

1. **先看人能否找回证据。** 按[手册](../../TRIAL.md)完成授权后的首轮试用。计入配置、纠错和主持提示。六名核心中至少四人能展示近期任务，再核实至少四人使用 B 更快且全对。只有至少三人能核实 C 改变的具体一步才扩充条件。当前未招募、未外发，不能从机器步数推算效果。
2. **追踪首查和无提醒的原因。** [开启跟踪](../../../src/app/product-watch.ts)与[检查结果](../../../src/app/product-check.ts)分开，现有[本地存储](../../../src/adapters/store-sqlite/store.ts)会更新最近的检查状态。下一阶段可优先验证能否复查选定一周的覆盖、缺页和实际提醒。主持人独立核实原始发布与手查情况，避免把当前无待看误算为当周无提醒。
3. **按设备补齐交付证据。** 在原生 Intel 和 Windows 安装版、便携版分别验证旧库重开、真实通知和剪贴板权限。跨平台交付和实际复用仍按[发布要求](../../RELEASE.md)与[产品蓝图](../../PRODUCT-BLUEPRINT.md)独立判断。
