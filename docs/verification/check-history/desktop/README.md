# 从开启跟踪到重启复查

[本轮验收](../README.md) · [旧版逐步记录](before/flow.json) · [新版逐步记录](after/flow.json) · [桌面操作脚本](../../../../scripts/check-history/verify.cjs) · [隔离入口](../../../../scripts/check-history/desktop.cjs)

**真实 Electron 窗口，合成输入。** 在「跟踪」分别从空档案开启 Claude Code 和 Codex CLI。Claude Code 主项在一周内检查 8 次，3 次有缺口，产生 4 次提醒。5 条进展全部标为已看，重启后仍能确认这 4 次提醒。对该桌面库的备份运行离线抽样，唯一候选是只查过一次旧版的另一主题。核实结论、是否独立核实、是否手查均留空。

## G0 · 同一输入下的变化

冻结 `main` 的 `3760cb25aada4e1cebfb7287f3f41041153b3076`。与上一轮验收点 `1a2c7b3` 只有四份目标、路线图和验收文档不同。基线通过 `git archive` 提取，未混入工作区源码。两侧均为包版本 0.2.2。原库 v37，本轮 v38。

| 路径 | 旧版 v37 | 本轮 v38 |
| --- | --- | --- |
| 开启后还没有执行检查 | [显示等待首次检查，同时提示检查有缺口](before/opened.png) | [区分尚未检查，给出主题、官方发布、下一步](after/opened.png) |
| 同仓库另一主题先检查 | [主项仍等待首次检查](before/shared.png)，已有正确的主题隔离 | [对照项完成，主项仍无本次记录](after/shared.png)，未将共享观察计作主项首查 |
| 完整检查、503、恢复 | [失败时保留 1 月 4 日 11:30](before/gap.png)，[恢复后正确提醒](before/recovered.png) | [保留最近尝试与完整时间](after/gap.png)，[恢复时可核对同批各条](after/recovered.png) |
| 下周重启 | [仅余最近状态和进展，没有检查历史入口](before/restart.png)，无法确认上周二的失败 | [直接进入检查历史](after/restart.png)，[上一周仍可核对 503](after/history-narrow.png) |

对照 24 个共同检查点，主题订阅数、最近尝试、完整时间、覆盖、缺口、待看、发布观察数、进展数、提醒数与请求数一致。新版另验证两次从当前结果回查原文和一次跨周复查，合计 27 个检查点。两轮新版复跑的 `flow.json` 逐字节一致。

## G1–G3 · 首查、失败与官方证据

应用停用排程以控制输入，跳过引导，清空主题成员。没有预填跟踪、发布观察、待看、个人条件、处置或交付。先在本地预览，比较数据库快照和来源请求数，再按 Enter 确认。每次确认增加 1 个订阅，不触发采集。随后用真实「重新检查主题」进入生产采集、跟踪与投递。以下均按 `Asia/Shanghai`，日期为 2027 年 1 月。

| 输入 | 实测 |
| --- | --- |
| Claude Code，4 日 10:30 首次 503，11:30 恢复 | [尚无完整检查](after/failure-first.png)。[只见开启前的 v2.1.347](after/first.png)，完整时间推进到 11:30，无提醒。通过「核对」打开查找框，校验版本并实际触发官方链接，系统打开操作由替身接收 |
| 5 日 503，6 日同批三个正式版，7 日低版本晚发 | 失败保留 4 日 11:30，恢复后 349、350、351 都可查，只提醒 351。[次日提醒较晚发布的 v2.0.99](after/patch.png) |
| 8 日有新正式版，单条历史接口 503 | [v2.1.352 产生进展，同时明确历史缺口](after/partial.png)。完整时间仍为 7 日 08:30。9 日补齐后，累计进展和站内提醒均维持 3 条 |
| Codex CLI，另一个空档案 | [开启](after/codex-opened.png)后，[合法空列表](after/empty.png)没有虚构版本链接。[仅两条 alpha](after/alphas.png)不产生提醒。两轮均完成检查 |
| 6 日新增无正文正式版 | [rust-v0.179.0 与 alpha 分列](after/codex.png)，产生 1 条待看。[只核对此正式版](after/no-body.png)，[窄窗](after/no-body-narrow.png)仍说明没有功能正文。核验官方链接和复制内容，未带入 0.180.0 或宣称兼容性 |
| 7 日第二页 503，8 日恢复，9 日转正先后待核，10 日移除源 | [第二页失败](after/missing-page.png)保留 6 日完整时间。8 日恢复。9 日[官方源 1/1 但正式发布时间待核](after/order.png)，10 日从「设置 → 本主题的事实源」取消勾选后[官方源 0/1](after/removed.png)。均保留 8 日完整时间和原有 1 条待看，移除后未再请求该源 |

**键盘与长文。** 1160 × 825 和 720 × 520 两种内容区。Enter 确认、打开历史、展开批次、定位版本。搜索框自动聚焦并填入版本。Tab 到选项，空格勾选，Enter 复制。[长文命中](after/long.png)和[窄窗](after/long-narrow.png)均可同时看到「仅限测试环境」「离线同步尚未开放」「请勿用于生产」。复制文字与当时预览逐字相同，保留节选提示。首次实操曾遇到异步复制期间按钮失焦。修正后验证复制完成和切换窗口尺寸后焦点仍在按钮上，Esc 分别关闭公开依据和检查历史，焦点回到对应入口。

## H1–H3、I1、I3 · 已读后重开上周，再抽样

1. 10 日 23:50 的一批里，[351 撤回、353 新增](after/combined.png)。两条待看，仅新增 1 次站内提醒。展开历史后逐条标已看，核对[本周尚未结束、当前已看、4 次提醒](after/read.png)，详情保持展开。
2. 退出应用，以原隔离档案于 11 日 08:30 重启。按键盘进入上一周，核验[8 次检查、4 次提醒](after/history.png)。每日次数为 2、1、1、1、1、1、1。3 条缺口均保留。和退出前逐条比较观察时间、批次、完整边界、原因、发布材料、提醒及已看状态。
3. 6 日的 351 仍保留[当时所见和后续撤回提示](after/then.png)，进入公开依据只显示[当前更正出处与失效提示](after/withdrawn.png)，无可选框或复制入口。另一主题显示[1 次检查、0 次提醒、6 天未检查](after/control.png)。
4. 两个跟踪项开启后、首次采集前即固定 `desktop` 范围和种子 `desktop1`，01 是 AI 综合，02 是跨主题对照。区间为当地 4 日 00:00 至 11 日 00:00，含起点、不含终点。关窗后用 SQLite 备份 API 复制桌面库，再经 `scripts/trial/audit.cjs draw` 冻结当周。预期和实测均为 01 有提醒、02 唯一候选，`population=1`，抽中 02。完整输入、内部 ID 和核对材料只存在于临时目录，结束时清理。此两项实验与[七项手算](../audit/README.md)独立编号。

### 核对账目

| 会话 | 模拟 GitHub 请求 | 期末观察 / 检查事件行 | 期末进展 / 待看 | 站内提醒 | 系统通知 | 外部打开替身 / 剪贴板替身 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Claude Code，两个主题 | 10 | 8 / 11 | 5 / 0 | 4 | 0 | 1 / 1 |
| 原库下周重开复查 | 0 | 8 / 11 | 5 / 0 | 0 | 0 | 0 / 0 |
| Codex CLI | 7 | 6 / 8 | 1 / 1 | 1 | 0 | 1 / 1 |

- `steps` 按操作记录 SQLite 行数和 IPC 读到的跟踪状态。时间是 Unix 毫秒。每步核对完整性、外键、`stories.check_json` 和待看计数。检查事件行包含启用事件，Claude Code 有 2 次开启和 9 次检查，Codex CLI 有 1 次开启和 7 次检查。请求数另计第二页和单条历史回查。
- 每次纯回查和复制前后逐行比较 `stories`、`story_updates`、`release_scans`、`release_observations`、`topic_sources`、`product_preferences`、`product_actions`、`deliveries`、`product_check_events`，差异为零。无额外提醒或采集。已看操作不改检查事件。条件、处置、定时交付始终为零。合成私密错误正文未进入检查历史、窗口、公开复制或应用日志。
- `sessions` 记录各次系统请求、模拟来源响应和复制长度。三个会话各拦截 1 次应用更新查询，未观察到其他被阻断的网络请求。系统通知能力固定为不可用，窗口使用真实站内路径。浏览器打开和系统剪贴板均拦截。未访问实际发布页、写真实剪贴板或发系统通知，未做系统级抓包。
- `previousWeek` 为桌面复查的合成记录，`draw` 为同库抽样结果。站内请求不能证明真人收到提醒。真人首查、手查、独立核实、漏报与实际复用均待验证。

## 独立复跑

在含完整历史的仓库根目录运行。需要图形会话、至少 1160 × 825 的可用内容区、Node 24、仓库指定的 pnpm 11 和 rsync。实测 macOS 27.3 arm64、Node 24.21.0、pnpm 11.1.2、Electron 44.11.3、Playwright Core 1.66.1、React 19.3.1、better-sqlite3 13.0.3、SQLite 3.53.4。此处仅覆盖开发版。原生 Intel 和 Windows 待验证。

以下命令复制当前工作区代码，也适用于新增文件尚未提交的情况。首次准备依赖可能联网。本机使用已有同架构开发版 `ELECTRON_OVERRIDE_DIST_PATH`、Playwright Core 和预编译依赖，安装时另加 `--offline`。请只对独立副本重建原生依赖。截图输出目录必须尚不存在。

```sh
set -e
repo="$PWD"
work="$(mktemp -d)"
mkdir "$work/base" "$work/app"
git archive 3760cb25aada4e1cebfb7287f3f41041153b3076 | tar -xf - -C "$work/base"
git archive HEAD | tar -xf - -C "$work/app"
rsync -a scripts/check-history "$work/base/scripts/"
rsync -a src scripts "$work/app/"
npm install --prefix "$work/tools" --no-audit --no-fund playwright-core@1.66.1
for tree in base app
do
  cd "$work/$tree"
  pnpm install --frozen-lockfile
  if [ -z "${ELECTRON_OVERRIDE_DIST_PATH:-}" ]
  then
    pnpm exec install-electron
    pnpm rebuild:native
  fi
  pnpm build
done
cd "$work/base"
NODE_PATH="$work/tools/node_modules" node scripts/check-history/verify.cjs "$work/before" --baseline
cd "$work/app"
NODE_PATH="$work/tools/node_modules" node scripts/check-history/verify.cjs "$work/after"
NODE_PATH="$work/tools/node_modules" node scripts/check-history/verify.cjs "$work/repeat"
cmp "$work/after/flow.json" "$work/repeat/flow.json"
node - "$work/before/flow.json" "$work/after/flow.json" <<'JS'
const assert = require('node:assert/strict')
const before = require(process.argv[2]).steps.map(({ copies, ...row }) => row)
const after = require(process.argv[3]).steps
  .filter(row => !row.name.startsWith('回查、') && !row.name.startsWith('跨周复查'))
  .map(({ copies, events, ...row }) => row)
assert.equal(before.length, 24)
assert.deepEqual(after, before)
JS
cd "$repo"
```

对照只剔除新版新增的三次独立回查、显式复制次数与 v38 新表行数。这些操作在脚本内另外逐次断言。断言失败、构建或离线抽样出错均返回非零状态。
