# Meerkat 开发指南

[返回首页](../README.zh-CN.md) · [English](DEVELOPMENT.en.md) · [使用指南](USAGE.md) · [数据、模型与分享](DATA.md)

## 从源码运行

在 Windows 或 macOS 上使用 Node.js 24 和 [package.json](../package.json) 锁定的 pnpm 11.1.2。以下命令都从仓库根目录执行。

```sh
pnpm install --frozen-lockfile
pnpm dev
```

`pnpm dev` 启动带热更新的桌面应用，使用默认用户目录。已有实例可能直接唤起原窗口。要验证首次启动、迁移或排程，请改用独立目录。以下示例适用于 PowerShell 和 Bash。

```sh
pnpm build
pnpm exec electron . --user-data-dir="$PWD/.verify-data"
```

首次使用空目录会进入引导。再次使用该目录会保留测试数据。目录隔离只改变 Electron 的用户数据路径，应用仍可读取环境变量和用户主目录下的凭据。

## 从终端读取简报

[`pnpm brief`](../scripts/brief.ts) 默认只读桌面数据库，无需启动 Electron。它不会迁移数据库。`export` 会写入指定的 Markdown 文件。

```sh
pnpm brief list --topic ai --json
pnpm brief show --topic ai
pnpm brief export --topic ai --date 2026-11-16 --out ./brief.md
pnpm brief search "LangChain" --limit 10
```

- 将 `ai` 和示例日期换成库中已有的主题 ID 或唯一名称、简报日期。默认选第一个主题，`show` 和 `export` 默认选最新一期。
- `search` 在全库检索采集条目。`list` 和 `search` 支持 `--json` 和 `--limit`，默认返回至多 20 条。
- 用 `--db <文件>` 指定其他数据库。遇到旧版库时，先核对[备份与恢复步骤](RECOVERY.md)，再用新版应用迁移。

## 验收采集、成稿与排程

**采集和成稿都会写库。** `run-once` 联网采集，将结果写入仓库内的 `data/meerkat.db`。`compose-once` 先查 `DEEPSEEK_API_KEY`，再查 `~/.dsh/.credentials.yaml`。找到密钥时会向 DeepSeek 发送素材，否则使用本地聚合。

```sh
pnpm run-once
pnpm compose-once --topic ai
pnpm brief list --db data/meerkat.db --topic ai
pnpm brief show --db data/meerkat.db --topic ai
```

`compose-once` 复用桌面重写流程，将简报和引用写回验收库，不重新采集、发送通知或推进跟踪。用 `--db` 选择已有测试库，用 `--out-dir` 修改默认导出目录 `out/`。草稿被拒或保留原版时，命令以状态码 1 退出，不导出新文件。

**验收排程**时，保持上面的隔离实例运行，完成引导后在另一个终端执行下列命令。将 `ai` 换成该库中的主题 ID。务必指定测试库，省略 `--db` 时脚本会使用 `MEERKAT_DB` 或默认桌面库。

```sh
pnpm prep-schedule 2 --topic ai --db .verify-data/meerkat.db
```

脚本会开启每日排程，将时间设为两分钟后，并清除上次运行标记。应用定时器到点触发采集。核对日志和通知后，在设置中恢复排程。

## 测试、构建与打包

提交前运行 `pnpm test` 和 `pnpm typecheck`。前者覆盖单元、界面交互、本地 HTTP 和脚本，后者检查主进程、渲染进程与测试代码。界面改动还需实际操作并核对截图。[合并请求检查](../.github/workflows/release.yml)会在 Windows 和 macOS 上额外执行 `pnpm build`，生成 `out/`。

| 任务 | 命令与验证范围 |
| --- | --- |
| 不启动 Electron | `pnpm verify:node` 在系统临时目录建库，验证存储和资源 |
| 诊断开发环境 | `pnpm verify:electron` 检查主进程和图标，`pnpm verify:sqlite` 检查原生 SQLite 和全文检索 |
| 检查构建结果 | `pnpm build` 后运行 `pnpm verify:app`。只读检查已有用户库，在独立临时库验证写入 |
| Windows x64 | `pnpm dist:dir` 生成解包目录，`pnpm dist` 生成 NSIS 安装包和便携版，产物位于 `release/` |
| macOS 本机检查 | `pnpm build` 后运行 `pnpm exec electron-builder --mac --dir --arm64 --publish never -c.mac.identity=-`，Intel 目标改用 `--x64` |
| 检查成品 | `pnpm verify:packaged [路径] [架构]` 在隔离目录启动成品，验证版本、资源、SQLite 和中文 FTS5。默认使用 `release/win-unpacked` 和当前 Node 架构 |

`verify:node` 和 `verify:app` 会将报告写入文档目录下的 `Meerkat/`。验收跟踪规则请看[固定样本与回放](RECHECK-EVALUATION.md)。签名、安装、升级和通知可见性需按平台单独验证，见[发布流程](RELEASE.md)和[真机记录](VERIFICATION-RESULT.md)。

## 排障

- **采集或成稿看似卡住**。先查看当前阶段和失败来源。普通[来源请求](../src/adapters/http/client.ts)默认每次限时 25 秒，[模型请求](../src/adapters/llm/chat-http.ts)每次限时 180 秒，包含读取正文。一次运行可能发出多个请求或重试，整轮耗时可能更长。
- **启动报 `bad option: --no-sandbox`**。清除当前终端的 `ELECTRON_RUN_AS_NODE`。PowerShell 使用 `Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue`，Bash 使用 `unset ELECTRON_RUN_AS_NODE`。
- **SQLite 加载失败**。运行 `pnpm verify:sqlite`，检查 `scripts/verify-result.json` 和目标架构。若 Electron 的原生依赖不匹配，运行 `pnpm rebuild:native` 后复测。打包可能改变原生依赖，建议与 Node 测试使用不同工作目录。
- **缺少 Electron 二进制文件**。本机开发需要下载 Electron。检查是否沿用了 CI 的 `ELECTRON_SKIP_BINARY_DOWNLOAD`。网络受限时可用 `ELECTRON_MIRROR` 指定可信镜像，node-gyp 下载 Node 头文件时可用 `npm_config_disturl`。

## 贡献约定

先对照[产品定位](../PRODUCT.md)和[功能设计](../DESIGN.md)确认要改变的行为。有关界面改动，请参考[视觉规范](VISUAL-WORLD.md)。复现用户报告的问题时，按[反馈指南](FEEDBACK.md)检查诊断材料是否含有个人数据。

遵循[工程准则](../AGENTS.md)与[架构设计](../ARCHITECTURE.md)。`core` 定义规则和端口，`app` 编排用例，适配器实现端口，`main` 组装。仓储接口保持同步，数据库结构以[迁移定义](../src/adapters/store-sqlite/schema.ts)为准。渲染层通过 `window.meerkat` 调用主进程，IPC 边界校验入参。脚本与桌面共用同一套用例。

代码注释使用英文，文档正文、界面与日志使用中文。提交信息用英文，标题用祈使句，正文解释原因。可用 `git config core.hooksPath .githooks` 启用[提交钩子](../.githooks/commit-msg)，它只检查标题中的非 ASCII 字符。提交前核对差异，排除密钥、个人数据、报告和构建产物。
