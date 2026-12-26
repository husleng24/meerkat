# 五分钟决策复核验收

2026-12-26 · 基线为已发布的 `v0.2.2`，提交 `6b82257f616f09e4f0b94eee94458c91851c8438`。以下结果来自本地验收。验收后经授权提交并推送至 `main`（`c6cfa37`），未修改版本号或发布。适用范围见[当时的验收目标](../../GOAL-DECISION-REVIEW.md)。

| 结论 | 可以确定的事实 | 仍缺什么 |
| --- | --- | --- |
| 工程交付通过 | A1–A5、B1、B4、C1–C3 和本机适用检查通过。B2 仅实验通过，已按目标隔离候选。143 个文件共 1,684 项测试通过 | 手选保存有限摘录，原发布页可能继续变化。未提交的理由只在当前复核区保留 |
| 自动判断未达标 | B3 正例含正确引文命中 5/16，明确撤回含正确引文命中 1/4，误判满足 0/24。保留 v0.2.2 默认判断，手工复核可用 | 旧规则也会漏读。未知不能推断为满足或明确不支持 |
| 平台部分覆盖 | macOS arm64 本机、x64 转译完成开发窗口和成品自检 | 缺原生 Intel、Windows、正式签名公证环境、系统通知可见与点击证明 |
| 用户价值待验证 | 九种组合均有可运行材料。演练通过不计为真人成功 | 尚无真人参与。A/B/C 成功人数、分母、耗时、误判与四周复用均待采集 |

## 起点与独立性

开始时 `HEAD` 与标签一致，已有路线图改动和目标文档保留。用 `git archive` 展开标签，在独立目录复跑原有 138 个测试文件，1,657 项通过。56 条固定案例、18 条开放声明和 24 条证据评测的默认输出均与基线逐字节相同。上轮留出集首次结果保留，旧版与当前默认均命中 4/8，误判满足 0/16。

旧 02、04、05、08 的漏判分别涉及同一句的后续说明、跨句转正与主体变体、中文动宾语序、带产品名的全体用户范围。[开发评测](../../RECHECK-EVALUATION.md)列出最小反例和证据。新材料在修改规则前由独立上下文预标并于 12:21:14 UTC 封存，SHA-256 为 `f23a4d3896d42a57bad598ac0a2500ad5dc0192e98f6b96048da207dd62dd56b`。候选冻结后才由预标方执行，两版使用完全相同的输入与预期。[首次结果与复算](b3/README.md)保留原始文件。未来再用这批材料只能作为回归。

## A · 连续桌面操作

本机使用 Electron 44.11.3 的真实窗口，Playwright 驱动点击、填写、调整窗口、退出及重开。正式渲染、预加载、IPC、采集用例、SQLite 和周回顾均运行。临时用户目录无个人数据、模型和账号。以本地时钟、HTTP 响应和系统接口替身隔离发布源、外部链接、凭据、剪贴板、通知和自启。检查的是应用向这些接口提交的参数。没有向用户剪贴板或通知中心投递。

时间和编号来自[十二周回放](../../section-research/PRODUCT-REPLAY.html)。下表省略 `2.1.` 前缀。349 和 353 使用[保存的短摘](../../../scripts/evaluate-rechecks.ts)，347 的英文概述按[蓝图中的云环境限制](../../PRODUCT-BLUEPRINT.md)构造。其余维护说明、环境、判断、503、补写、改名、更正和撤回均为测试材料。截图中的 349 撤回不能作为真实产品事实引用。

| 项目 | 输入和预期 | 实际与证据 |
| --- | --- | --- |
| A1 通过 | 在用 347，设置技能正式开放与非交互模式。348 选择继续等。349–351 一批只提醒 351，从今日一次定位 | [今日](desktop/today.png)有两条待看，分别为此前的 348 和本批 351。[点开](desktop/focus.png)已展开对应产品的依据。[同批](desktop/batch.png)可查 349 的事件订阅测试，技能仍未证实 |
| A2 通过 | 352 完整检查未处置，再采 353，预期 1、5、6。单独修改条件不能算新版本 | [对照](desktop/compare.png)和[最小窗口](desktop/small.png)显示本次 353、处置后 349–353、比在用高 348–353。上次 347 限制与当前 353 声明均附时间、版本及链接。自动状态为未知。手填要求后单列条件变化 |
| A3 通过 | 503 不推进检查。恢复后手选较早批次，写下重测理由，不应自动已读 | [缺口](desktop/gap.png)保留 08:30 并可重查。[恢复](desktop/recover.png)推进到 08:32，本次 0 版。手选 [349](desktop/selection.png) 后，仍有 4 条待看。手选依据和规则对 353 的引用各自保留。[重启后的周回顾](desktop/weekly.png)找回等待与重测两条选择 |
| A4 通过 | 同一记录先补写，再撤回，重复采集与重启不应改写历史或重复提醒 | [普通修改](desktop/changed.png)单列，无更正提醒。模拟撤回只新增 1 条更正，标已看后重启仍有其余 4 条待看。[窄窗历史](desktop/small-weekly.png)保留原文。[旧版快照](desktop/legacy-arm64.png)缺原文时明确提示。另用 SQLite 回归覆盖明确更正、改名、旧修订晚到 |
| A5 通过 | 编辑、复制期间到达修订，重复与迟到保存均不能误写 | [原预览](desktop/copy.png)更正后[失效](desktop/guard-revoke.png)，草稿仍在且保存按钮禁用。第二次复制经重新预览，包含撤回句，排除了失效摘录。两次写入均无环境甲、条件乙、计划丙、草稿丁。诊断包、日志、反馈文件及复制内容也通过合成标记断言 |

[同一档案的观测记录](desktop/flow.json)包含两次剪贴板参数、检查时间、SQLite 行摘要和通知接口参数。10 次官方源请求含初次核对、失败、恢复、补写、撤回和重放。数据库内有 4 条新版本进展、1 条更正、2 条处置。对应 5 次系统通知替身调用，应用内提示 0 次，独立条件通知 0 次，打开外链 0 次，渠道交付 0 条。完整性检查通过，无外键错误。窗口焦点会影响应用内与系统通知间的分配。

**回归依据。** [连续操作](../../../tests/decision-evidence.test.ts)覆盖相同毫秒的同内容写入、条件改回原值、逆序回执、部分回查后恢复和同标识改名。[复核组件](../../../tests/product-ui.test.tsx)覆盖刷新与未返回的复制校验、失效重选、失败保留草稿和退出。[今日](../../../tests/watch-ui.test.tsx)覆盖从其他页面返回时丢失待看区位置的问题。[周回顾](../../../tests/review-page.test.tsx)和[真实文件导出](../../../tests/privacy-exports.test.ts)另有独立断言。实际窗口为 1160 × 825 与 720 × 520，已查看截图。并发与乱序使用可控制返回顺序的测试和数据库事务，未模拟两台物理设备。

## B · 自动判断与提醒

| 项目 | 目标 | 实际与证据 |
| --- | --- | --- |
| B1 通过 | 回放原 346 条，保留同批原文与提醒去重 | [回放](../../../tests/product-replay.test.ts)覆盖原 84 天。93 个正式版、78 次提醒、15 个较早正式版可查，重放无重复。18 例声明命中 6/6，误判 0/12 |
| B2 仅实验通过 | 旧 24 例命中至少 7/8，不丢原命中，反例无误判 | [隔离候选](../../../scripts/experimental/replay-rechecks.cjs)命中 8/8，误判 0/16，四个配对反例误判 0/4，开发回归 63 项通过。默认仍为 4/8 |
| B3 失败 | 正例至少 12/16，误判满足 0/24，明确撤回正确引用至少 3/4 | [首次比较](b3/comparison.json)中，旧版为 4/16、0/24、2/4，候选为 5/16、0/24、1/4。两版均有 32/40 未知。候选已移出应用，默认与旧版 40 条完整返回一致。[构建检查](../../../scripts/experimental/verify-default.cjs)扫描 116 个输入，未检出实验入口 |
| B4 通过 | 生产采集路径提醒 50/50，误报 0/6，重复 0/56 | [原 56 例逐条采集两次](../../../tests/product-recheck-collect.test.ts)，只替换 HTTP，第二页故障使用 503。提醒三项均符合，条件命中 12/12，误判满足 0/44。额外[证据评测](../../../scripts/evaluate-evidence.ts)命中 5/5，误报 0/19，重复 0/7。模拟原稿无来源 5/13，准入后无来源 0/4 |

## C · 可重复的对照试用

| 项目 | 目标 | 实际与证据 |
| --- | --- | --- |
| C1 通过 | 三题各三种方式，共 9 组，同截止点和材料 | [验证输出](trial/verification.txt)记录 A 三份原始材料和 B、C 六个真实窗口。甲查 349 测试限制，乙查两条预发布和唯一正式版 0.179.0，丙只把 352 与 353 计入新增。A 未操作第三方工具 |
| C2 通过 | 条件、处置和已读不跨题，不联网或发送 | [启动器](../../../scripts/trial/run.cjs)每题创建临时目录。[试用进程](../../../scripts/trial/desktop.cjs)只注册必要操作。每题关闭后重复清理，另强制中断 C 丙再重开，状态均重置。窗口级未观察到外部请求，未做全系统抓包。整个启动器被强制结束时可能留下孤立的临时目录 |
| C3 通过 | 含配置和纠错、四项全对、300 秒边界、配对、缺失与跨周复用均可复算 | [合成输出](trial/score.json)与[手算断言](../../../tests/trial.test.ts)一致。核心组合成总秒数为 980、480、781。五分钟内全对为 1/4、2/4、2/4。配对降幅中位数为 30%、0%。复用 1/4，同证据跨周不重复计。退出、无事件和零分母单列 |

试用截图含主持人演练输入，仅用于验收。甲 [B](trial/B甲.png) / [C](trial/C甲.png)，乙 [B](trial/B乙.png) / [C](trial/C乙.png)，丙 [B](trial/B丙.png) / [C](trial/C丙.png)。[试用手册](../../TRIAL.md)含六人轮换表、空白模板和主持人答案。真人数据不进仓库。产品按北京时间回看七天，复用按参与者当地自然周统计。

## 工程与平台

Node 24.21.0，pnpm 11.1.2，macOS 27.3 arm64，Electron 44.11.3，原生 ABI 149，SQLite 3.53.4。全量测试 1,684/1,684，指定三个回归文件 19/19，主进程、渲染和测试类型检查及构建均通过。临时 HOME 下 Node 自检 11/11，应用自检 12/12。Vite 警告未来原生配置加载器可能不支持现有写法。

[升级脚本](../../../scripts/verify-review-upgrade.ts)从标签生成真实 v37 合成库。连续两次原样打开，结构、外键、完整性和全库摘要一致，判断 1、个人条件 1、旧处置 2、待看 1、交付 2 条均保留。模拟交付含接受与失败各 1 条。追加手选处置并单独标已看，重复操作被拒，重启后新旧记录均可查。[输出](upgrade.txt)中的摘要只用于同轮比较。结构无变化，无需迁移或生成迁移前副本。桌面另用同一脚本的 `--keep` 副本，标已看后退出，按[恢复步骤](../../RECOVERY.md)移走工作库及配套文件，复制回旧库，重开验证待看从 0 恢复为 1，原两条选择仍在。

| 平台 | 开发窗口首启 | v0.2.2 重开与恢复 | 成品 | 通知 |
| --- | --- | --- | --- | --- |
| macOS arm64 本机 | [首启](desktop/first-arm64.png)通过 | [旧库](desktop/legacy-arm64.png)及恢复通过 | 本地 DMG 校验、挂载、复制、签名完整性与成品自检通过 | 已核对替身调用，系统展示与点击未验证 |
| macOS x64，Rosetta | [首启](desktop/first-x64.png)通过 | 重开及[恢复](desktop/restored-x64.png)通过 | x64 本地 DMG 同项通过 | 系统展示与点击未验证 |
| 原生 Intel | 未验证 | 未验证 | 无真机 | 未验证 |
| Windows x64 安装版 | 未验证 | 未验证 | 未在 Windows 安装 | 未验证 |
| Windows x64 便携版 | 未验证 | 未验证 | 未在 Windows 运行 | 未验证 |

本轮未触发 CI。两份本地 DMG 使用临时签名、未经公证，只在隔离目录验证。开发版 x64 SQLite 首次启动超时，随后单独完成 x64 应用自检，再按原命令和原时限复跑成功。系统曾输出沙箱扩展权限警告，打包器也提示临时签名下的库校验风险。已核对两个实际包内的 SQLite 及中文 FTS5，不据此推断 Gatekeeper 或真实分发体验。

| 本轮未发布镜像 | SHA-256 |
| --- | --- |
| arm64 | `b0bbe2389e40b68c1ed72ed4098c2b2e8f0ba14013309b76483f9525a3fa5023` |
| x64 | `53a10dbb7367f1d9499fb04fc5bded0469310dd0bef0efc052b152f9fe37e463` |

## 从干净环境复跑

使用含本轮改动和本地 `v0.2.2` 标签的源码副本，安装 Node 24、指定 pnpm、Git、tar 和 shasum。以下命令从仓库根目录执行。依赖准备可能需要联网，质量评测和试用材料均可离线运行。B3 脚本成功退出表示首次失败可重现、默认路径一致，独立质量结论仍为失败。

```sh
git rev-parse 'v0.2.2^{commit}'
pnpm install --frozen-lockfile
pnpm exec tsx scripts/evaluate-rechecks.ts
pnpm exec tsx scripts/evaluate-declarations.ts
pnpm exec tsx scripts/evaluate-evidence.ts
node --import tsx docs/verification/0.3.0-rc.1/holdout.ts
node scripts/experimental/replay-rechecks.cjs
sh docs/verification/next/b3/replay.sh
pnpm exec vitest run tests/product-replay.test.ts tests/review-product.test.ts tests/production-journey.test.ts
pnpm exec vitest run tests/product-recheck-collect.test.ts tests/decision-evidence.test.ts tests/product-ui.test.tsx tests/review-page.test.tsx
pnpm exec tsx scripts/verify-review-upgrade.ts
pnpm test
pnpm typecheck
pnpm build
node scripts/experimental/verify-default.cjs
COREPACK_HOME="$HOME/.cache/node/corepack" HOME="$(mktemp -d)" pnpm verify:node
node scripts/trial/score.cjs --example
git diff --check
git status --short
```

另在独立副本运行 Electron，避免改动日常原生依赖。已准备好对应开发版时，可用 `ELECTRON_OVERRIDE_DIST_PATH` 指向发行目录并略过下载。本机对已准备的副本使用 `pnpm --config.verify-deps-before-run=false`，防止重新链接依赖。应用自检用临时入口设置 `userData` 和 `documents`，传入 `--verify` 后加载构建的主进程。成品按[发布手册](../../RELEASE.md)验证，使用 `--publish never`，没有上传。

```sh
pnpm install --frozen-lockfile
pnpm exec install-electron
pnpm rebuild:native
pnpm build
pnpm verify:sqlite
pnpm verify:electron
tools_dir="$(mktemp -d)"
npm install --prefix "$tools_dir" --no-audit --no-fund playwright-core@1.66.1
NODE_PATH="$tools_dir/node_modules" node scripts/trial/verify.cjs "$tools_dir/captures"
```

最后一条命令自动跑完九组及中断恢复。主持人逐题操作可用 `node scripts/trial/run.cjs C 丙`，方式换为 A、B、C，题目换为甲、乙、丙。[完整命令与模板](../../TRIAL.md)列出每一组的用法。

## 下一步投入

1. 先保留可靠的合并阅读、前后原文检索与公开复制。自动判断仍有明显漏读，暂不扩大支持范围。若继续研究，应先验证撤回主体与跨句限定，再用全新封存材料独立评测。
2. 有授权后按[产品蓝图](../../PRODUCT-BLUEPRINT.md)观察真实任务。第 15 天用六位核心参与者的 4/6、4/6、3/6 三个门槛判断人群、合并阅读和个人条件的增益。若只有合并阅读有效，优先投入查找与复制。第 90 天要求准确性不降、配对耗时降幅中位数至少 30%，并观察至少 20 位满四周者中是否有 8 位跨周依据新证据处置。分别报告五分钟内四项全对的人数和失败原因。
3. 扩大发布范围前补齐原生 Intel、Windows 安装与便携版、签名公证和系统通知送达验证。未进行外发、真实渠道试投、招募或收费。
