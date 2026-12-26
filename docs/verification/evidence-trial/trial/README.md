# 对照试用与公开依据验收

2026-12-26 在 macOS arm64 上以 Node 24.21.0、pnpm 11.1.2、Electron 44.11.3 和 Playwright Core 1.66.1 演练。起点为 `c6cc19234cf51ddfd0de192fb159c6218a63c07f`，工作区干净，与 `c6cfa37` 仅相差四份文档。

**工程演练通过，用户价值待验证。** A 只核验三份材料，可交给参与者在原工具里查阅。B、C 使用真实 Electron 窗口、生产界面组件、预加载、进程间通信和 SQLite。题面与材料取自[任务卡](../../../../scripts/trial/cards.ts)，条件与回答为合成演练数据。本页及截图仅供主持人核查。没有招募、实测第三方工具用时或观察真人复用。

## D0　从同一份材料复现

先用 [基线脚本](baseline.cjs) 在独立的 `c6cc192` 副本逐题启动 B 和 C。B 展开「发布历史」后只有原文链接。C 打开「复核与记录」，尝试手选后展开「复制公开说明」。六窗均无关键词检索入口。未保存处置也未写入系统剪贴板。见[基线选择项、预览全文与中断原因](before.json)。

| 题 | 基线中断点 | 同题复测的操作与结果 |
| --- | --- | --- |
| [甲](before-甲.png) | C 手选 349 后整批预览仍包含 350、351 | [B](B甲.png) 和 [C](C甲.png) 均用 4 步打开查找、搜索 `events`、选择 349、复制。仅带 349 链接和事件订阅的套餐及测试限制 |
| [乙](before-乙.png) | 无正文的正式版不可手选，整批预览缺少功能正文缺失说明 | [B](B乙.png) 和 [C](C乙.png) 均用 4 步打开查找、搜索 `0.179.0`、选择正式记录、复制。两个 alpha 均可查，附件只含正式版，并标明没有功能正文 |
| [丙](before-丙.png) | 手选 347 后预览仍只含 352、353 | 打开查找，分别搜索「部分云环境」和 `generally` 并选择 347、353，第 6 步复制两条。[B 对照](B丙-对照.png)和 [C 对照](C丙-对照.png)均区分材料概述与官方原句。再移除 347、重新复制，累计 8 步。[B](B丙.png) 和 [C](C丙.png) 只附 353 与通用核对提示 |

步数只计从「查找与复制依据」开始的一次完整取证，点击、一次完整输入或选取各为一步。批次定位、历史逐条核查、C 配置、填写意见和另行注入的故障恢复均单独执行。基线无法完成同样的操作，不能据此计算节省时间。真人计时包括查阅、填写、配置和纠错。

## E1–E3　验证对照

- **E1 通过。** [两组窗口](../../../../scripts/trial/view.tsx)使用相同的取证组件和作答区。B 不读取个人匹配，实测从预加载调用条件读写时主进程均无对应处理器。C 增加条件输入与核对反馈，计时阶段的直接处置请求也被拒绝。甲、丙分别保留「尚不能确认正式开放」和「指定环境未证实」，乙为手工核实。两组都不显示处置入口与主持答案。原有 C 手选和处置检查保留在单独的非计时窗口。
- **E2 通过。** 9/9 组合逐条核对题目、截止点、阶段、版本与材料。B、C 每题实际复制的内容和步骤逐项相等。正常复制后另移除附件，让下一次写入失败一次。两组都未写出失败内容，预览与草稿仍在，重试只产生一次成功写入。独立比对复制前后的条件、处置、进展、交付四张表，内容无变化。每题最终仍为 1 条待看、0 次处置、0 条交付，B 无条件，C 只有手工设置的 1 条条件。验收脚本再单独标为已看并核对归零。
- **E3 通过。** 6 个对照窗口外，另开 2 个 C 丙窗口验证中断与重开，5 个非计时窗口验证旧处置、手选、重复重置和再次中断重开。共 13 个独立档案，每次清理两遍并检查目录消失。新题查询、选择、预览、附件、意见、条件、处置均从空白开始。窗口拒绝非本题资源，未观察到外部请求。试用入口不加载日常启动流程，未启动调度、通知或交付。系统剪贴板由窗口内存替代，检查了快捷键拦截和剪贴板事件取消，未读取或更改系统内容。未做全系统抓包，未测试整个主持启动器同时被强杀时的临时目录清理。

[逐项输出](matrix.json)中的 `steps` 和 `text` 是实际操作及最终预览，`paired` 是丙题双选内容。`localWrites` 包括故障后的成功重试。`afterCopy` 为断言逐行相等后的记录数。[运行日志](verification.txt)列出 3 份原始材料及 13 次开窗。手动检查了三张基线截图和本轮八张界面截图。双选的长预览可在框内滚动。

## 从干净副本复跑

使用 macOS 或 Linux 桌面，准备 Node 24 和 pnpm 11。以下在含本轮实现的独立源码副本中执行。首次安装依赖可能需要联网，试用任务不依赖网络。若本地已准备好 Electron，设置 `ELECTRON_OVERRIDE_DIST_PATH` 指向对应开发版 dist 目录。验收时使用了已准备好的原生模块副本。

```sh
root="$PWD"
tools="$(mktemp -d)"
mkdir "$tools/base" "$tools/before"
git archive c6cc19234cf51ddfd0de192fb159c6218a63c07f | tar -xf - -C "$tools/base"
npm install --prefix "$tools" --no-audit --no-fund playwright-core@1.66.1
export NODE_PATH="$tools/node_modules"
(
  cd "$tools/base"
  pnpm install --frozen-lockfile
  pnpm exec install-electron
  pnpm rebuild:native
  pnpm build
  node "$root/docs/verification/evidence-trial/trial/baseline.cjs" "$tools/before"
)
pnpm install --frozen-lockfile
pnpm exec vitest run tests/trial.test.ts tests/trial-window.test.ts tests/trial-conditions.test.tsx tests/product-ui.test.tsx tests/public-evidence-ui.test.tsx
pnpm typecheck
pnpm exec install-electron
pnpm rebuild:native
pnpm build
node scripts/trial/verify.cjs "$tools/after"
```

基线脚本要求旧行为仍可复现。当前[自动验收](../../../../scripts/trial/verify.cjs)未通过任一断言时以非零状态退出。每轮使用新的输出目录。真人试用只使用[主持手册](../../../TRIAL.md)的逐题启动命令。
