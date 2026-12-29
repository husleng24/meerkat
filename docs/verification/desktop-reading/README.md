# 从今日进展到周回顾

2026-12-28，Windows x64，Electron 44.11.3 开发版，尚未发布。截图来自隔离的桌面窗口，使用真实应用、IPC 和 SQLite。新闻、产品发布、撤回与判断均为验收样例。网络、时钟和系统副作用受控，未读取个人资料库或使用真实密钥。

![两条待看、一项检查缺口和前一天的简报](today-1160.png)

## 操作与结果

| 路径 | 验收结果 | 窗口截图 |
| --- | --- | --- |
| 首次使用 | 可查看虚构示例，收起后原选择不变。无密钥首跑读取一次模拟 RSS，展示 4 条。重新加载后直接阅读，回看引导未再次采集。 | [首屏](first.png) · [窄窗](first-small.png) · [示例](preview.png) · [本地聚合](keyless.png) |
| 今日 | 跨日旧稿上方同时看见两条待看和一项检查缺口。展开可区分本次检查和上次有效检查。 | [窄窗首屏](today-720.png) · [检查详情](gap.png) |
| 速览与原文 | 点击第二条展开相应标题，打开来源依据后可核对三份原文。收起重开保留未提交的判断。 | [详情](reading.png) · [窄窗](reading-small.png) |
| 开启跟踪 | 点击一次保存默认跟踪，进入管理页可见「等待首次检查」。已保存的判断仍在。 | [跟踪](tracking.png) · [窄窗](tracking-small.png) |
| 复核与周回顾 | 当时的引用与后续更正、撤回分开显示。待核事项排在个人决定之前，内容判断可回看。 | [复核](pair.png) · [窄窗复制失败后重试](narrow.png) · [更正与撤回](weekly.png) · [内容判断](review.png) · [窄窗](review-small.png) |
| 导航与设置 | 850 像素宽时用键盘进入资料库四个页面。Ctrl+K 聚焦搜索，Ctrl+J 聚焦对话，Esc 收起。设置在窄窗改用下拉菜单。 | [资料库](library.png) · [设置](settings-wide.png) · [窄窗](settings.png) |

## 同一份长简报的前后对照

基线取自实施前的工作区，包含原有速览跳转改动。两次均使用[同一份 24 条样稿](../../../tests/fixtures/brief-real.md)，无待看跟踪，保持默认展开状态。记录主阅读区的内容总高度和初始位置下最后一条的顶部坐标，单位为 CSS 像素。末条进入视口所需的最小滚动距离约为顶部坐标减去窗口高度。

| 窗口 | 内容总高度 | 末条顶部位置 | 末条进入视口约需滚动 | 截图 |
| --- | --- | --- | --- | --- |
| 1160 × 825 | 6,770 → 2,132 | 6,176 → 1,739 | 5,351 → 914 | [修改前](base-today.png) · [修改后](final-today.png) |
| 720 × 520 | 7,528 → 2,813 | 6,883 → 2,399 | 6,363 → 1,879 | [修改前](base-small.png) · [修改后](final-small.png) |

两版从速览定位唯一目标都只需一次点击。现在点击速览会同时展开目标，直接从列表读摘要需点一次标题。自动化逐条比对标题顺序及展开后的原文链接，验证定位和展开不会标为已读。高度变化只能说明默认列表占用空间减少。

## 复现

在仓库根目录使用已构建的开发版。桌面回放依赖 `playwright-core`，本次在临时目录安装 1.66.1 并通过 `NODE_PATH` 加载。每次提供新的输出目录。回放固定设备缩放为 1，避免系统缩放改变视口。

```sh
pnpm typecheck
pnpm build
pnpm test
node scripts/verify-reading.cjs reading-results
node scripts/check-history/verify.cjs history-results
node scripts/verify-public-evidence.cjs evidence-results
node scripts/selection-replay/verify.cjs selection-results
```

类型检查、构建和四组回放通过。检查历史回放覆盖两个产品、部分失败和恢复。公开依据回放覆盖重启、更正和撤回。设置回放完成两个窗口会话，33 张业务表内容保持不变。

## 自动化结果与限制

| 环境 | 通过 | 失败 |
| --- | ---: | ---: |
| Node 25.2.1，实施前 `pnpm test` | 1,800 | 11 |
| Node 25.2.1，实施后 `pnpm test` | 1,845 | 11 |
| Node 24.24.0，隔离运行 `node node_modules/vitest/vitest.mjs run --maxWorkers=4` | 1,854 | 2 |

Node 25 两轮的失败用例名称完全相同，未跳过测试或放宽断言。以下按实际观察记录，尚未定位所有底层原因。

- `database-recovery` 两项分别出现应保留 3 份备份却有 5 份、临时文件仍在。Node 24 均通过。
- `trial-audit` 一项在移除周记录后仍报告「漏报增加」。Node 24 通过。
- `trial-handoff` 八项中，三项再次创建保存目录时遇到已有目录，一项旧库表已存在，两项独立副本校验提前拒绝，一项评分表校验失败，一项创建目录符号链接失败。Node 24 仍有两项未通过，分别在[目录链接](../../../tests/trial-handoff.test.ts#L103)和[文件链接](../../../tests/trial-handoff.test.ts#L297)的测试准备阶段收到 Windows `EPERM`。未修改系统权限。

未验证真实外部来源、在线模型、系统通知送达、其他平台或签名安装包。按[试用手册](../../TRIAL.md)单独记录阅读用时、主动复查次数和一周后能否找回原始决定与理由。尚无本轮真人试用结论。
