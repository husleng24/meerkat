# 主持人离线交接验收

2026-12-26 至 27 · [Goal 与停止条件](../../GOAL-TRIAL-HANDOFF.md) · [主持人手册](../../TRIAL.md) · [脱敏终端记录](terminal.txt) · [基线](baseline/README.md)

**8/8 项工程验收通过，真人效果待验证。** 在新合成目录里，主持人通过中文终端选定七项、冻结四周，移走数据库后预览、取消、保存核对单，再逐周补录。主持人直接查 SQL **0 次**、手编 JSON **0 次**。旧流程需要查询一次、映射七项、写一份计划、筛出四份材料并手改十二个回答。

四周的候选和抽中项与[旧结果](baseline/draws.json)一致。**手查从 2/2 降到 1/2，漏报从 0/2 升到 1/2，结论为「漏报增加」。** 这些是预定的合成答案，不能据此推断用户更省心或产品实际漏报率。

## 一条命令复现

在仓库根目录使用 Node 24 和已安装的仓库依赖运行。无需网络、模型、密钥、个人档案或已有试用目录。

```sh
node docs/verification/trial-handoff/replay.cjs
```

[脚本](replay.cjs)创建临时目录，每次操作启动新的真实命令进程。先比较四周抽样，移走数据库，核验空白状态、取消、独立文本、错码拒绝和补录，再比对[完整匿名评分](baseline/summary.json)与冻结原件。结束清理临时样例。通过返回 0。将临时副本中第二周的预期抽中项从 04 改为 06，实测返回 1，仅提示 `合成复跑失败，请检查「冻结第2周」。`

## 八项验收

| 项目 | 操作与预期 | 结果与证据 | 边界 |
| --- | --- | --- | --- |
| J0 通过 | 在干净的 `e3544f8` 上复原原流程，保留改动前的可比结果 | [旧手册实测](baseline/README.md)与七项手算一致。原有 150 文件、1,752 项及下方旧回归全通过。先复现缺少引导和换种子后还能冻结第二周两项失败 | 旧手册含手工步骤，复跑脚本只用于验证其结果 |
| J1 通过 | 仅从显式独立副本选择，取消和失败不改原库 | [引导回归](../../../tests/trial-handoff.test.ts)验证同产品重名、暂停、归档重建、取消、过期预览、丢失、仓库路径、链接、未合并日志和超前结构。实际 v37 测试库只列历史不明，字节不变，无核对表 | 名称和时间只留在主持人端。各项特征完全相同时须凭编号独立核实，无法确认则取消 |
| J2 通过 | 确认前复核范围、时区、种子和连续周，确认后不能更换 | [终端准备](terminal.txt)确认前不显示抽样。重复编号和周、截止过早、周未结束、切换样本、真人回放时钟、抽样前改种子和删掉已冻结周均被拦截。100 项预览与实际映射一致 | 新增计划摘要识别意外变更，不能防止掌握全部原件者重建整份试用 |
| K1 通过 | 复用自然周和既有抽样，重排、重启、补查、已看均不换样 | [首周手算](../check-history/audit/README.md)与[原抽样回归](../../../tests/trial-audit.test.ts)一致。首周仅 01–04，四周候选 4、6、6、6，抽中 01、04、06、01。冻结原件逐字节相同，无候选或历史不明不出表 | 统计产生过的提醒，不能推断实际送达 |
| K2 通过 | 预览后才保存，脱离数据库能阅读单项官方证据 | [预发布](sheets/01.txt)、[开启前的旧版](sheets/02.txt)、[两次 503](sheets/03.txt)、[七天未检查](sheets/04.txt)均只含本项。[材料回归](../../../tests/trial-reviewer-sheet.test.ts)核对日期、启停顺序、夏令时、缺口、遗漏和官方地址。异常字段、夹带私密内容、非官方链接拒绝 | 文本不执行脚本，程序没有打开链接或外发。单独阅读不能代替独立查证 |
| K3 通过 | 三项初始未知，补录和纠错前显示差异 | [输入与回显](terminal.txt)逐项确认。[测试](../../../tests/trial-handoff.test.ts)覆盖无进展、漏报、源缺失、未独立核实、未知手查、错周、错码、错样本、只读目录、取消、中断、重复和过期修改。失败保留旧答，重复仅计一周 | 无法替主持人判定回答真实性。只保留当前核对表，获准的独立依据另存 |
| L1 通过 | 移走数据库复算，缺资料不作可比结论 | [完整输出](baseline/summary.json)与基线一致，第 15 天 4/6、4/6、3/6，第 90 天效率与复用判定不变。缺首尾周、口径改变、手查未知、源缺失或未独立核实均待验证。格式错误、混合样本或错配拒绝，汇总和错误无私人标记 | 空白试用没有接触或有效首查时，第 15、90 天不生成判断 |
| L2 通过 | 从空目录走完交接，再复跑桌面、九组和完整回归 | [真实终端](terminal.txt)共 1 次准备样例、16 次独立引导。含 4 次冻结、5 次预览、4 次补录、2 次复算及首次固定计划。152 文件、1,770 项通过。桌面和原规则结果见下文 | 终端由自动输入驱动，未招募参与者。未打包或发布 |

## 复现与修正

- 旧版只能在首周冻结后通过 `draw.json` 得知原计划。原测试中修改种子后再冻结并未抛错。现由[引导](../../../scripts/trial/guide.ts)在确认时附加 `plan.check`，沿用原 JSON 格式。每次冻结还复核已有日期目录。[交叉复跑](baseline/replay.sh)验证新版能读旧周，旧版能使用新计划并读取新版回答，回退仍能复算。旧版不会检查新增的摘要，须随目录保留。
- 首次引导允许截止日早于计划末周，百项预览曾把按字符排序的代号显示给错误的项。补录时还曾只核对评分表顶层样本。三项均先出现失败，再分别改为校验整个观察窗、使用原选择映射和复用原评分器验证整表。十个空白分配位不会产生首查或处置。
- 真实终端发现逐行输出误带了列表序号与整组数组。两个 Codex CLI 项在选择和确认清单里一共显示 32 次。改为每行仅传一条文字，回归实测共 4 次。终端记录将临时目录替换为 `$home`、合成主题改为「主题01」等，并去除终端控制序列。核对代号随每次建档变化。
- [材料格式化](../../../scripts/trial/reviewer-sheet.ts)初版会把同日稍晚的暂停排到早先的检查前，也会把缺少发布时间的版本显示为已知正式版。现按观察时刻排列，并拒绝矛盾字段。四个样张分别在独立演练中事前只选第 1、2、3、4 项，其他输入沿用终端记录。每次冻结首周、预览确认后，单独复制纯文本并删除临时试用，再读四份样张。未改动七项对照的种子。
- 临时目录同一时刻只允许一次计划写入或一次本周写入。周数据临时写完再整体移入，纠错先重读核对表再原子替换。追加终端实测中，将首周三个字段改为「漏报、否、否」，在最后确认处按 Ctrl+C。退出码为 1，提示「输入中断，未保存」，原表逐字节不变。突然断电与文件系统故障未做实机注入，恢复方式见[手册](../../TRIAL.md)。

## 回归命令和实测

macOS 27.3、Apple Silicon、Node 24.21.0、pnpm 11.1.2、Electron 44.11.3、Playwright Core 1.66.1。基线从本地含标签仓库克隆，初始分支 `main` 干净，提交 `e3544f8aa0025f1ad4fdd84c3bac76dbe2bb980c`。新增的两条复跑命令和 18 项测试在改动后执行，既有命令在改动前后均执行。

```sh
set -e
sh docs/verification/trial-handoff/baseline/replay.sh
node docs/verification/trial-handoff/replay.cjs
pnpm exec vitest run tests/trial-handoff.test.ts tests/trial-reviewer-sheet.test.ts
sh docs/verification/check-history/audit/replay.sh
pnpm exec vitest run tests/check-history.test.ts tests/check-history-ui.test.tsx tests/trial-audit.test.ts tests/trial-study.test.ts tests/trial-window.test.ts tests/privacy-exports.test.ts tests/product-recheck-collect.test.ts
pnpm exec tsx scripts/verify-review-upgrade.ts
sh docs/verification/next/b3/replay.sh
node scripts/trial/score.cjs --example | diff -u docs/verification/next/trial/score.json -
node scripts/trial/score.cjs --study-example | diff -u docs/verification/evidence-trial/score/summary.json -
pnpm test
pnpm typecheck
pnpm build
node scripts/experimental/verify-default.cjs
COREPACK_HOME="$HOME/.cache/node/corepack" HOME="$(mktemp -d)" pnpm verify:node
git diff --check
git status --short
```

新增 18 项、既有定向 53 项和全量测试通过。类型检查、构建和 Node 自检 11/11 通过。两次旧库升级、失败回滚和重开通过。[56 例提醒集](../../../tests/product-recheck-collect.test.ts)命中 50/50、误报 0/6、重复 0/56。两份旧评分逐字节不变，生产默认 40 条与 v0.2.2 一致。[B3](../next/b3/README.md)复现原有未通过项，未作为默认实现。

### 独立副本与真实窗口

按[完整桌面命令](../check-history/README.md#从独立副本复跑)导出 v37 对照，另建当前工作区副本，复制变更，使用已缓存的依赖执行 `pnpm install --offline --frozen-lockfile`。没有替换日常应用或连接个人数据目录。在独立副本重跑上述完整回归，1,770 项全通过。三组附加定向测试各通过 157、62、78 项，存在交集，不与全量相加。

- 两种架构各在全新 `QA_DIR` 使用对应的 `ELECTRON_OVERRIDE_DIST_PATH`，执行 `pnpm verify:sqlite`、`pnpm verify:electron` 和 `HOME="$QA_DIR" node scripts/run-electron.cjs verify-app.cjs`。两次 SQLite 均返回 `ok`，主进程通过，应用均为 12/12。主进程退出时出现 macOS 沙箱扩展提示，退出码均为 0。
- arm64 运行 `scripts/check-history/verify.cjs`，v37 的 24 步与 v38 同步骤一致，v38 另有 3 步回查。两次重放的[历史流程](../check-history/desktop/after/flow.json)与[720 × 520 截图](../check-history/desktop/after/history-narrow.png)和原记录逐字节一致。[1160 × 825 截图](../check-history/desktop/after/history.png)首次相同，第二次解码到 8 位 RGBA 后有 62 个像素不同，最大通道差 24。逐张查看，展开项、撤回、503 和焦点标识一致。脚本实际操作键盘并断言焦点。
- `scripts/verify-public-evidence.cjs` 通过。相比上次，公开取证的两次提醒由站内改走系统通知替身，逐步两渠道之和、交付状态、5 次剪贴板调用和其余字段相同。重复采集和重启没有额外提醒。程序没有核实系统实际送达。
- `scripts/trial/verify.cjs` 的 A 三题、B 和 C 各三题共九组与[原矩阵](../evidence-trial/trial/matrix.json)逐字节一致。共 13 次窗口操作，包含中断、重开和处置，未计为真人复用。

**仍待验证。** 真人能否无协助完成、核对正确率、真实首查、效率、手查与漏报变化、跨周复用、线上来源、真实系统通知与粘贴均需另外验证。x64 是 Rosetta 下的开发版，原生 Intel 及 Windows 安装版、便携版实机仍未覆盖。
