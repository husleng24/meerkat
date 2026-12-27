# 选材试算的真实桌面验收

[九项验收](../README.md) · [操作脚本](../../../../scripts/selection-replay/verify.cjs) · [进程观察](../../../../scripts/selection-replay/desktop.cjs) · [逐次结果](flow.json)

## 实测结果

2026-12-27 在 macOS 27.3 arm64 上使用 Node 24.21.0、pnpm 11.1.2、Electron 44.11.3 与 Playwright Core 1.66.1。两个会话共 22 个检查点通过。未测 Intel Mac、Windows、Linux 或签名安装包。

| 内容区与操作 | 预期与实测 | 截图核对 |
|---|---|---|
| 1160 × 825，鼠标 | 先把设置草稿改为 58，试算仍取已保存上限 10。输入 12 后新增 2、移除 0、保留 10。15 份输入的五类计数分别为 1、1、1、2、10 和 1、1、1、0、12 | [首屏](compare.png)可见主题、时间窗、上限和候选数。列表单独纵向滚动，分页和筛选可达 |
| 1160 × 825，查证 | “撤回”排第 12，20 分。已保存规则下超出上限，试算后进入候选。第 12 版当时标题为“撤回前的开放公告”，未混入第 120 版。按原标题还可找回已离开窗口的材料 | [详情](withdrawal.png)可见摘录和版本锚点。[七期历史](history.png)可见命中、未找到、预览、记录不足、来源失败与仅复用 |
| 720 × 520，重启后键盘 | 设置页显示已保存值 10，无上次试算。再次编辑草稿，从设置内用 Tab、Enter 进入并试算、查找、展开，Esc 退出后焦点回到入口，草稿保持 58 | [初始焦点](focus.png)选中数字。[首屏](compare-narrow.png)完整呈现两侧总数。[展开后](withdrawal-narrow.png)可见焦点框、名次、原因、链接与查证按钮 |
| 720 × 520，历史 | 按精确条目进入历史，焦点转到历史标签。用 Tab 到达原文链接，按 End 滚动至最后一期 | [历史首屏](history-narrow.png)可见两期“记录不足，无法还原”。[列表底部](history-end.png)可见第七期“仅复用本地 2 个来源” |

初测展开详情出现 5 像素横向溢出，窄屏底部的原文链接需要额外滚动。调整箭头尺寸和对话框布局后重新构建并复跑。以上八张图已逐张检查，未见横向溢出、控件遮挡或隐私标记。

宽屏还验证了非法值 9、201、11.5，同上限重试、清空、无匹配、按来源筛选、翻页、合并与缺少摘录、此前引用和未选板块。变更上限会立即清除旧结果。将一次上限 12 的响应暂存，退出并以 11 重开后再释放，仍为新增 1。切换主题可以分清没有来源、没有历史和窗口内没有材料。

两次会话均核对了 33 张业务表，重启前后内容一致，试算期间未检测到提交、写语句、网络请求、邮件投递、系统或站内通知、剪贴板写入、外链打开或标记泄露。[机器记录](flow.json)列出每次检查、表名、SQL 查询次数和 IPC 调用次数。宽屏会话含三次主题切换触发的七类设置和简报读取。中断时一次试算已在主进程计算，但界面未收到会话标识，后续重试会替换它，故开启比关闭多一次。

## 独立复跑

使用带有图形会话的开发环境、Node 24 和项目锁定的 pnpm。准备匹配本机架构的开发版 Electron 44.11.3，目录中须包含 `default_app.asar`。临时工作副本从含本轮实现的仓库创建。若运行时尚未安装，在独立副本执行 `pnpm exec install-electron`。初次安装依赖可能需要联网，操作脚本只读取本地合成材料。

```sh
set -e
repo="$PWD"
work="$(mktemp -d)"
git clone -q --no-hardlinks "$repo" "$work/app"
rsync -a "$repo/src/" "$work/app/src/"
rsync -a "$repo/scripts/selection-replay/" "$work/app/scripts/selection-replay/"
mkdir "$work/tools"
npm install --prefix "$work/tools" --no-audit --no-fund playwright-core@1.66.1
export NODE_PATH="$work/tools/node_modules"
cd "$work/app"
pnpm install --frozen-lockfile
if [ -z "${ELECTRON_OVERRIDE_DIST_PATH:-}" ]; then
  pnpm exec install-electron
fi
pnpm build
node scripts/selection-replay/verify.cjs "$work/result"
cat "$work/result/flow.json"
```

若使用已有的开发版，先设置 `ELECTRON_OVERRIDE_DIST_PATH` 指向对应的 dist 目录。脚本要求全新的结果目录，失败返回非零。每次运行都新建临时 HOME、用户档案与 SQLite 库，两个会话共用本次合成库，退出后清理档案。可复用本机缓存执行 `pnpm install --offline --frozen-lockfile` 和 `npm install --offline`。

## 判断依据

- [窗口样本](../../../../scripts/selection-replay/fixtures.ts)与[历史样本](../../../../scripts/selection-replay/history-fixture.ts)写入同一临时数据库。时钟固定在北京时间 2026 年 12 月 27 日 10 时。停用定时计划，并将自动更新最近成功时间设为此刻，避免与后台任务混算。
- 使用真实构建的主进程、预加载、界面和数据库。复用[隔离启动器](../../../../scripts/check-history/desktop.cjs)，禁用联网，替换自动启动、系统通知和外链打开。操作从进入「设置 → 选材策略」后开始计数。启动时的迁移、预置和恢复操作单独处理。
- 每个检查点比较业务表全行摘要和只读连接的 `data_version`，并观察应用进程实际执行的 SQL 写语句。检查采集、模型和推送共用的 HTTP 请求边界、邮件传输创建、系统与站内通知、剪贴板和外链。记录此段期间的 IPC 名称，不记录用户输入或库中正文。
- 跨主题和第八期的合成标记不得出现在试算接口返回、对话框、可见窗口、截图或应用日志。全局「设置」在试算以外按设计列出所有来源，针对这部分另核对当前视口。未打开外部原文，原文核对限于链接和版本锚点。
- 模拟中断仅拒绝一次 IPC 返回，模拟延迟仅暂存真实计算结果。两种情形均保留实际业务用例执行。桌面测试不能证明真实读者的阅读效率和其他系统上的交互。
