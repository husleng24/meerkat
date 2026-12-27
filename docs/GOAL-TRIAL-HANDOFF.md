# Meerkat Goal｜让主持人独立完成一次无提醒复查

**[八项工程验收通过](verification/trial-handoff/README.md)，真人效果待验证。** 基线 `e3544f8` 已支持[按周复算](verification/check-history/README.md)，[旧流程](verification/trial-handoff/baseline/README.md)仍需手查数据库、手写映射、挑出材料和改写核对表。现可用[中文离线引导](TRIAL.md)完成。下方保留执行目标与验收条件。

## 复制到 Codex Goal

```text
在当前 Meerkat 仓库执行 docs/GOAL-TRIAL-HANDOFF.md 的 J0–J2、K1–K3、L1–L2 共 8 项。先读 AGENTS.md、docs/TRIAL.md 和 docs/verification/check-history/README.md，检查分支与工作区，保留已有改动。以 v38 检查历史、现有七项抽样和四周评分为基线。

让主持人只用明确指定的隔离试用副本，在不查 SQL、不手编 JSON 的情况下，完成选择范围、冻结一周、预览并生成仅含抽中项的本地核对材料、补录独立结论和参与者手查回答、离线复算。核对者无需原库即可读懂范围、缺口和官方出处。默认不填任何真人结论。冻结后不能换样或覆盖原始证据。

沿用已有按周解释、抽样、评分和公开出处校验。先复现问题并写失败测试，再打通最短操作流程。使用隔离数据、固定时钟和真实操作，验证正常、取消、失败、重启、缺周、错配、越权读写和隐私边界。逐项记录预期、实测、证据及风险，直接实施到所有可执行项通过。

交付代码、测试、独立复跑脚本、中文手册和 docs/verification/trial-handoff/README.md。保持九组对照、旧评分、提醒质量基线和 B3 候选隔离。没有参与者或额外设备时完成其余工程验证，用户价值和未覆盖平台单列待验证。未经另行授权，不读取日常档案、不招募、不外发、不提交、不推送、不发布。
```

## 完成时应能演示什么

主持人在仓库外选定一个合成试用目录。两款产品分属七个跟踪项，其中有同一产品的不同主题。主持人只通过中文操作入口选定范围，复核种子、时区和四个周一，冻结首周。核对者只拿到抽中项的独立材料，可以指出哪天查过、哪天缺了什么、该查哪条官方发布。主持人另行记录核实结论与参与者的回答。移走数据库后仍能算出四周结果。

优先在[离线入口](../scripts/trial/audit.cjs)提供中文引导，允许终端或本地窗口。日常桌面无需新增常驻功能。用例继续复用[自然周](../src/app/check-history.ts)、[抽样](../scripts/trial/audit.ts)和[原评分器](../scripts/trial/study.ts)。保留既有命令与文件兼容性。若需要修改持久化结构，先以失败用例说明现有字段无法表达的事实，并补旧文件升级和回退验证。

## J · 主持人能独立准备

| 项目 | 输入与操作 | 通过条件 |
| --- | --- | --- |
| J0 冻结基线 | 从干净副本运行下文命令。逐步照现行手册准备一次合成试用 | 记录手查表、手写字段和人工复制步骤，保存四周候选、选中项和匿名汇总。新流程使用相同输入比较。先为缺失行为建立失败用例 |
| J1 选择范围 | 显式选择仓库外的独立试用副本。包含同产品不同主题、暂停、归档后重建。测试取消、丢失文件、路径指向仓库、链接文件、旧版及超前结构 | 主持人可凭产品、主题和状态区分跟踪项，无需输入数据库 ID。只读，不迁移。未指定副本时不查日常目录。重名可辨，取消无写入。无法判断的历史单列，不能将缺项当作零提醒 |
| J2 预览与固定 | 自选样本类型、范围代号、连续前后期周、当地时区与预定种子，复核后确认。尝试重复编号、重复周、周未结束、改种子、切换样本类型 | 决定前展示范围和用途，不提前显示抽中项。确认后可重开，已冻结的周无法替换。真人模式不得接受模拟时钟。不完整或变更的计划不能产生可比结论 |

## K · 核对者只拿到必要材料

| 项目 | 输入与操作 | 通过条件 |
| --- | --- | --- |
| K1 对照抽样 | 按[七项手算](verification/check-history/audit/README.md)执行，重排输入、重启、补查、标已看后复核 | 上海当地 2027-01-04 首周候选为 01–04，`population=4`。固定原种子时四周依次抽中 01、04、06、01。无候选或历史不足不生成核对表，原冻结文件字节不变 |
| K2 生成核对材料 | 先预览再显式保存。分别选中合成预发布、旧版、503 和整周无检查。将材料放入没有研究目录和数据库的本地环境 | 仅含本项产品、周界及时区、核对代号、启停、每日检查、缺口、官方标签和出处、待查问题。不得携带其他候选、内部 ID、私人主题名、原文全文、路径、判断、凭据或样例答案。打开不请求网络。只允许用户主动打开核实过的官方地址 |
| K3 补录与纠错 | 从空白开始，分别输入无进展、漏报、源缺失、未独立核实和手查未知。试验错周、错样本、重复提交、中断、只读目录、修正已录答案 | 结论、是否独立核实、是否另行手查分别输入，默认未知。身份和周次匹配后才可保存。重复操作不重复计分。修改前可核对差异，失败不损坏上一份有效答案，取消不写入。不能据点击或复制填入首查、真实复用或独立结论 |

## L · 独立复算与交付

| 项目 | 输入与操作 | 通过条件 |
| --- | --- | --- |
| L1 复算 | 两个前期周、两个后期周。完成补录后移走隔离库，用现有评分入口复算。依次制造缺首周、缺尾周、口径变化、样本混合、手查未知、源缺失和独立核实缺失 | 手查 2/2 → 1/2，漏报 0/2 → 1/2，必须报告「漏报增加」。不完整时待验证，混合样本、错配或格式错误拒绝。第 15 天、第 90 天的其他判断与旧汇总相同。错误消息和计分输出均无个人标记 |
| L2 完整交付 | 从空目录连续演示准备、冻结、预览、取消再生成、独立补录、重启与复算。重放原有桌面流程与九组对照 | 记录全部命令、运行环境和实际输入输出。通过中文入口完成，直接查询 SQL 和手编 JSON 各 0 次。保留脱敏终端记录，涉及窗口时另验常用和 720 × 520 截图、键盘与焦点。提供一条失败返回非零的离线复跑命令和八项验收表 |

## 验收起点和停止条件

在含标签的工作区，使用 Node 24 与仓库指定的 pnpm 11。先冻结既有结果，再运行新增回归和完整命令。以下验证只使用合成样例。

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

按[本轮复跑记录](verification/check-history/README.md)在独立副本验证真实 Electron、九组试用与 SQLite。提醒固定集维持 50/50、误报 0/6、重复 0/56。默认 40 条完整输出不变，B3 仅复现原失败。报告须将新增复跑入口与上方回归一起列出。

八项可执行工程验收通过，才可结束。任何错误取样、样本替换、隐私标记泄露、无依据代填或破坏旧文件都要修复后重测。合成任务只证明操作路径可行。真人能否独立完成、是否减少手查、是否降低漏报及真实复用，需要在另获授权的试用中验证。
