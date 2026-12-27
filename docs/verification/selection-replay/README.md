# 选材试算与历史引用 · 工程验收

2026-12-27　[原始 Goal](../../GOAL-SELECTION-REPLAY.md)九项本地工程验收通过。未发布。先看[使用说明](../../PROMPT-SYSTEM.md#试算选材与历史引用)、[两侧对照](desktop/compare.png)、[未入选原因](desktop/withdrawal.png)和[七期引用](desktop/history.png)。

**固定案例。** 在「开发工具」主题输入上限 12，查找“撤回”。通用阅读下，`v12` 得 20 分，排第 12。原上限 10 时它超出名额，试算新增 `v11` 和 `v12`。当期存档中同一条目的原标题为“撤回前的开放公告”。两个标题分别来自当前材料和当时记录，不能据此推断当时的候选名次、模型取舍或送达情况。

## 逐项结果

| 项目 | 输入 | 预期 | 实测 | 状态 | 证据 | 剩余风险 |
|---|---|---|---|---|---|---|
| M0 | 改动前源码、17 份合成报道、两套规则 | 固定四组正式选材结果，先暴露能力缺口 | 15 份在窗，14 个代表。旧界面缺入口，损坏记录与空记录无法区分，逐条试算用例缺失。导出旧源码再算与留存完全一致 | 通过 | [起点](baseline/status.txt) · [失败摘录](baseline/failures.txt) · [原结果](baseline/prepare.json) | 固定分数不验证上游评分质量 |
| M1 | 两套规则各做 10 → 12、12 → 10、10 → 10 | 同批前缀，顺序、分数、共同来源等同正式用例 | 新增／移除／保留分别为 2/0/10、0/2/10、0/0/10。重复计算相同。草稿 58 未混入已存上限 10 | 通过 | [人工预期](expected.json) · [实测](results.json) · [对照测试](../../../tests/selection-replay.test.ts) | 后续有新材料须重新试算 |
| M2 | 同 ID 多源、跨主题、90 天与 48 小时边界 | 每份只有一种去向，两边各计 15 份 | 五类依次为 1/1/1/2/10 和 1/1/1/0/12。上海、洛杉矶均通过毫秒边界测试。原文冲突会中止试算 | 通过 | [输入](../../../scripts/selection-replay/fixtures.ts) · [逐份记录](results.json) · [分区复跑](checks.txt) | 窗口外材料没有可追认的去向 |
| N1 | 两种窗口、鼠标和键盘、草稿、延迟响应与重启 | 能查、能退、能重试，焦点和主题正确 | 首次 16 项、重启后 6 项通过。越界、空结果、切换主题、通信失败和迟到响应未串用结果。退出回到入口且保留草稿 | 通过 | [操作与截图](desktop/README.md) · [组件测试](../../../tests/selection-replay-ui.test.tsx) | 未覆盖读屏器或其他系统缩放 |
| N2 | 本主题 8、6、0 期，另一主题同期及损坏记录 | 取最近至多七期，按当时身份和标题回查 | 8 期只返回 7 期，共 5 条可读引用。`v12` 只命中 12 月 27 日。`v120`、预览、第八期与另一主题未误命中。6 期和 0 期按实显示 | 通过 | [历史输入](../../../scripts/selection-replay/history-fixture.ts) · [逐期结果](results.json) · [历史测试](../../../tests/selection-history.test.ts) | 旧记录缺字段时保留未知 |
| N3 | 无偏好与工具升级、版本锚点、转载、预告、开放、暂停、更正 | 复用排序，保留可核对内容，转载不增名额 | `v12` 分别排第 12 和第 10。仅标题、低分副本、不同版本、超限与跨日更正仍可定位，合并项保留原地址和已有摘录 | 通过 | [排名与反例](../../../tests/selection-replay.test.ts) · [发布条目](../../../tests/release-entries.test.ts) · [详情](desktop/withdrawal-narrow.png) | 关键词偏好不能识别事实真伪或自动撤回 |
| O1 | 只读库、206 条额外材料、桌面成功及失败路径 | 每页至多 10 条，数据和外部调用无变化 | 206 条跨 21 页无漏重。33 张表内容、数据库版本不变，业务写入和监测到的外部调用均为 0。跨主题标记未泄露 | 通过 | [只读复跑](replay.cjs) · [进程观测](../../../scripts/selection-replay/desktop.cjs) · [表名与计数](desktop/flow.json) | 内存占用随窗口内材料量增长，未做极限压测 |
| O2 | 真实开发版 Electron、全量回归、九组既有对照、B3 | 桌面可操作，既有结果和默认规则不变 | 8 张图逐张检查，1,797 项测试、类型检查、构建通过。试用矩阵及两份评分逐字节一致，B3 失败可复现，默认 40 条一致 | 通过 | [检查摘录](checks.txt) · [九组对照](../evidence-trial/trial/README.md) · [B3](../next/b3/README.md) | 仅 macOS arm64 开发版，真人效果未知 |
| O3 | 原始目标、独立副本、手写预期及故意错误的副本 | 使用说明、复跑入口、逐项证据可独立核对，错误应明确失败 | 旧源码、当前用例、桌面均在隔离环境复核。将 15 改成 16 返回 1，提示 general 窗口份数，原件未改 | 通过 | [负向结果](checks.txt) · [使用说明](../../PROMPT-SYSTEM.md#试算选材与历史引用) · [设计](../../../DESIGN.md) · [架构](../../../ARCHITECTURE.md) · [路线图](../../ROADMAP.md) | 首次配置依赖可能需要网络和本机图形会话 |

## 起点、手算和反例

初始 `main` 与 `origin/main` 均为 `7f5f6f789fd0421032dc8af2ed1508f25642c05b`。已有 [11 个改动路径](baseline/status.txt)，包括资源清理、测试改动、调研和目标文件。保留原有工作，在路线图和目标文件上更新完成状态。先用内存 SQLite 和正式 `prepareRecompose` 记录[四组输出](baseline/prepare.json)，条目三列为 ID、分数、共同来源。随后写下失败用例，再改实现。[失败摘录](baseline/failures.txt)末两项是复核时补测的 ID 冲突与超长字段，修复后均已通过。

[人工期望](expected.json)取自 [Goal 的固定样本](../../GOAL-SELECTION-REPLAY.md#固定样本与人工期望)。北京时间 2026-12-27 10 时，回看 48 小时，只选 `product`。17 份去掉别的主题独有的 `foreign` 和 49 小时前的 `old`，余 15 份。按下列次序核对。

1. `s2` 的低分 `v02` 合并至 `s1` 的同一原文。`prev` 在本主题今天零点前 1 毫秒引用，`otherbucket` 属于未选板块。共去掉 3 份，余 12 条参与排名。今天零点的 `v01` 和仅在另一主题此前引用的 `v02` 均保留。
2. 前九名为 `v01` 至 `v09`，依次 30 至 22 分。通用阅读的末三名为 `v10` 21、`v11` 21、`v12` 20。工具升级中“撤回”加 1.5、“预告”减 2.5，末三名为 `v12` 21.5、`v11` 21、`v10` 18.5。每轮只变上限。新增的两条分别为 `v11、v12` 和 `v11、v10`，反向正好移除这两条。
3. 每侧按合并、此前已引用、板块未选、超出上限、进入候选对账。按代表 ID 计算新增、移除、保留。反转同分输入时，跨来源按来源 ID 排序，同一来源沿用输入顺序。90 天起点计入排除范围，早 1 毫秒不计。窗口起点计入输入，早 1 毫秒不计。
4. [结果文件](results.json)保留两组 10 → 12 的全部 15 份去向、分数、合并根据、历史及未变表数。反向和相同上限在独立库断言。[正式用例](../../../src/main/daily.ts)和[试算](../../../src/app/selection-replay.ts)共用[窗口读取与去重排序](../../../src/app/reusable-items.ts)，没有第二套计分逻辑。

### 历史逐期核对

历史样本单独生成，不给选材样本补写引用标记。下表以精确查询 `v12` 为例。日期均为 2026 年 12 月。[可读记录](desktop/history.png)的总数以全部引用计，搜索后只计匹配项。

| 日期 | 当时保存的输入 | 预期与实测 |
|---|---|---|
| 27 日 | 正式引用两条 | 命中“撤回前的开放公告”，锚点 `#v12`。另一条已出窗口，仍可按“窗口外旧版”或“工具周刊”查回 |
| 26 日 | 引用 `v120` | 可读记录中未找到 `v12` |
| 25 日 | 预览中含 `v12` | 仅预览，不能证明已发布 |
| 24 日 | 缺追溯记录 | 记录不足，无法还原 |
| 23 日 | JSON 损坏 | 记录不足，无法还原 |
| 22 日 | 引用 `v03`，3 个来源中失败 1 个 | 未命中，显示失败数，具体漏抓文章未知 |
| 21 日 | 引用 `v02`，只记录复用 2 个来源 | 未命中，只说明本地复用，不判断采集是否成功 |

第八期及另一主题各含同 ID 反例，均未返回。相同日期被改写时，已打开的历史保持原值，重新试算才看到替换后的记录。历史是保存下来的证据，不保证含每个草稿版本。

## 只读与回归的核对方式

- [独立脚本](replay.cjs)在临时目录播种后关闭写连接，用只读存储运行真实用例，比较 33 张表的全行内容和另一连接的 `data_version`。临时库运行结束后清理。另核对分页、完整输出、历史边界和跨主题隔离。
- [桌面脚本](../../../scripts/selection-replay/verify.cjs)对真实构建的主进程、预加载和界面做鼠标及键盘操作。固定时钟，隔离用户目录，启动时先确认能观察到 SQL 读写，再从设置页开始计量。两次会话核对 SQL、整表摘要、另一连接的版本、IPC 和外部调用边界。覆盖简报与引用、策略、已读、判断、检查、提醒、排程、交付和试跑评分。成功、空结果、失败、重试、取消、迟到、切换及重启全过程未观察到额外写入、采集、模型请求、通知、剪贴板写入、打开外链或投递。未用回滚恢复表内容。
- [桌面记录](desktop/README.md)说明各图的检查和外部替身。宽屏含切换主题后的常规读取。一次模拟通信中断发生在主进程算完后，下次开启替换未送达的结果。两次复跑的 `flow.json` 一致。八张图按内容、焦点、滚动可达性和遮挡检查，不要求不同机器像素一致。
- [既有九组对照](../evidence-trial/trial/matrix.json)和两份评分样例均与留存一致。[四周演练](../trial-handoff/README.md)仍报告手查 2/2 → 1/2、漏报 0/2 → 1/2，未将手查减少判为改进。B3 候选仍未达标且隔离，生产默认和 v0.2.2 的 40 条完整输出及判分一致。测试仍有 Vite 未来默认配置加载方式的兼容性提示。

## 从独立副本复跑

在仓库根目录使用同一个 Bash 或 zsh 终端。需要含基线提交和 `v0.2.2` 标签的 Git 历史、rsync、图形会话和至少 1160 × 825 的可用内容区。实测 macOS 27.3 arm64、Node 24.21.0、pnpm 11.1.2、Electron 44.11.3、Playwright Core 1.66.1。无需 API 密钥、真实档案或手改数据库。

### 1. 准备副本

本轮尚未提交，单独 clone 不会带上工作区改动。先核对 `git status`，下面只同步列出的源码、测试、配置和文档，并在副本中保留起点已有的删除。若实现已进入提交，干净工作树无需额外同步。初次安装可能联网，已有缓存可给 pnpm 和 npm 的 install 加 `--offline`。本机复用已有开发版 Electron，预先设置 `ELECTRON_OVERRIDE_DIST_PATH` 指向分发目录，并复用已缓存的 Playwright Core。

```sh
set -e
repo="$PWD"
work="$(mktemp -d)"
git status --short --branch
git rev-parse HEAD 'v0.2.2^{commit}'
git clone -q --no-hardlinks "$repo" "$work/app"
git ls-files -z --modified --others --exclude-standard -- src scripts tests docs DESIGN.md ARCHITECTURE.md .gitignore electron-builder.yml |
  while IFS= read -r -d '' filename; do
    if [ -f "$filename" ]; then printf '%s\0' "$filename"; fi
  done | rsync -a --from0 --files-from=- ./ "$work/app/"
if [ ! -e scripts/verify-result.json ] && [ -f "$work/app/scripts/verify-result.json" ]; then
  mv "$work/app/scripts/verify-result.json" "$work/old-result.json"
fi
mkdir "$work/tools" "$work/home" "$work/verify"
cd "$work/app"
node --version
pnpm --version
pnpm install --frozen-lockfile
npm install --prefix "$work/tools" --no-audit --no-fund playwright-core@1.66.1
if [ -z "${ELECTRON_OVERRIDE_DIST_PATH:-}" ]; then pnpm exec install-electron; fi
export COREPACK_HOME="${COREPACK_HOME:-$HOME/.cache/node/corepack}"
export NODE_PATH="$work/tools/node_modules"
export HOME="$work/home" TMPDIR="$work/verify"
proof=docs/verification/selection-replay
```

### 2. 重算改动前结果

在另一个目录只展开基线源码和清单，将同一份合成输入交给旧 `prepareRecompose`。复用副本依赖，直接由 Node 加载 TypeScript。`cmp` 成功时没有输出。

```sh
mkdir -p "$work/before/scripts/selection-replay"
git archive 7f5f6f789fd0421032dc8af2ed1508f25642c05b src package.json tsconfig.json | tar -x -C "$work/before"
cp scripts/selection-replay/fixtures.ts scripts/selection-replay/baseline.ts "$work/before/scripts/selection-replay/"
ln -s "$PWD/node_modules" "$work/before/node_modules"
(cd "$work/before" && node --require tsx/cjs -e 'const {selectionBaseline} = require("./scripts/selection-replay/baseline"); console.log(JSON.stringify(selectionBaseline(), null, 2))') > "$work/base.json"
cmp "$work/base.json" "$proof/baseline/prepare.json"
```

### 3. 验证输出及故意错误的预期

默认命令先核对手算事实与旧版结果，再比对两组完整输出。`--json` 可导出当前实测用于逐行检查。负向试验只改临时文件，必须退出 1 且指出 general 窗口份数。

```sh
node "$proof/replay.cjs"
TZ=Pacific/Honolulu node "$proof/replay.cjs" --json > "$work/other-zone.json"
cmp "$work/other-zone.json" "$proof/results.json"
node -e 'const v = require("./"+process.argv[1]);v.input=16;console.log(JSON.stringify(v))' "$proof/expected.json" > "$work/wrong.json"
result=0
node "$proof/replay.cjs" --expect "$work/wrong.json" > "$work/expected-error" 2>&1 || result=$?
test "$result" -eq 1
grep -F 'general 窗口份数' "$work/expected-error"
```

### 4. 选材、回归与构建

新测试 3 个文件 27 项、指定回归 8 个文件 90 项，均包含在 155 个文件的 1,797 项中。时区复跑不重复计数。B3 脚本退出 0 表示与已留存的失败结论一致。

```sh
pnpm exec vitest run tests/selection-replay.test.ts tests/selection-replay-ui.test.tsx tests/selection-history.test.ts
TZ=Asia/Shanghai pnpm exec vitest run tests/selection-replay.test.ts
TZ=America/Los_Angeles pnpm exec vitest run tests/selection-replay.test.ts
pnpm exec vitest run tests/recompose.test.ts tests/selection-policy.test.ts tests/selection-policy-settings.test.tsx tests/prompt-dryrun.test.ts tests/brief-trace.test.ts tests/release-entries.test.ts tests/daily-publication.test.ts tests/privacy-exports.test.ts
node docs/verification/trial-handoff/replay.cjs
sh docs/verification/next/b3/replay.sh
node scripts/trial/score.cjs --example > "$work/s1.json"
cmp "$work/s1.json" docs/verification/next/trial/score.json
node scripts/trial/score.cjs --study-example > "$work/s2.json"
cmp "$work/s2.json" docs/verification/evidence-trial/score/summary.json
pnpm test
pnpm typecheck
pnpm build
node scripts/experimental/verify-default.cjs
git diff --check
git status --short
```

### 5. 操作真实桌面

需开发版 Electron，含 `default_app.asar`。本机直接使用 SQLite 预编译模块。若需重建，参照[独立副本说明](../check-history/README.md#从独立副本复跑)，仅在临时副本使用 `pnpm rebuild:native`，保留可由 Node 加载 SQLite 的环境。以下两个输出目录必须为新路径。

```sh
node scripts/trial/verify.cjs "$work/trial"
cmp "$work/trial/matrix.json" docs/verification/evidence-trial/trial/matrix.json
node scripts/selection-replay/verify.cjs "$work/desktop"
cat "$work/desktop/flow.json"
git diff --check
git status --short
```

按[截图对应表](desktop/README.md)核对 `$work/desktop` 下的八张图及 22 个检查点。两个会话的 `writesAndEffects` 应全为零。记录包含平台、版本及读取次数，跨平台时按行为核对。

## 未验证项

未验证原生 Intel Mac、Windows、Linux、签名安装包、外部原文在线可达性或真实用户档案。没有招募、外发或发布。能否减少手查和漏报、是否跨周复用仍需按[既定试用手册](../../TRIAL.md)另行验证，评分口径不变。
