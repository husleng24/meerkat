# Meerkat

[English](README.md) · **简体中文**

**让你轻松看清任何领域的变化。**

一个本地优先的每日简报工具：你在意哪个领域，它就只留真正变了的事，并告诉你和昨天比什么变了。

![侧栏：领域分组与主题列表](docs/assets/ui-two-level-sidebar.png)

> v0.2.1 · typecheck / build 通过 · macOS 本机构建与运行，Windows 由 CI 出包

## 下载

到 [Releases](https://github.com/husleng24/meerkat/releases) 下载安装包：

| 平台 | 文件 |
|---|---|
| macOS（Apple Silicon） | [Meerkat-0.2.1-arm64.dmg](https://github.com/husleng24/meerkat/releases/download/v0.2.1/Meerkat-0.2.1-arm64.dmg) |
| macOS（Intel） | [Meerkat-0.2.1-x64.dmg](https://github.com/husleng24/meerkat/releases/download/v0.2.1/Meerkat-0.2.1-x64.dmg) |
| Windows（安装版） | [Meerkat-0.2.1-x64.exe](https://github.com/husleng24/meerkat/releases/download/v0.2.1/Meerkat-0.2.1-x64.exe) |
| Windows（便携版） | [Meerkat-0.2.1-portable.exe](https://github.com/husleng24/meerkat/releases/download/v0.2.1/Meerkat-0.2.1-portable.exe) |

macOS 两个架构都已用 Developer ID 签名并由 Apple 公证，正常双击即可打开。
Windows 仍未代码签名：SmartScreen 选「更多信息 → 仍要运行」即可，但发布者会显示为未知。

## 它是什么

- **本地优先的桌面简报工具**：数据、密钥、简报都在你自己机器上，没有服务端
- 面向每天只有 5 分钟、想知道"这个领域今天真正变了什么"的人
- 按「领域 → 主题」组织：一个领域是一组主题，一个主题有自己的源、排程和简报
- **AI 只是默认示例**（默认源与提示词为它调过）；领域/主题/源模型是通用的，时装、芯片、政策
  加好源后走同一套流程

## 它不是什么

- 不是资讯聚合器：目标是**少而准**，一期 15–24 条，宁少勿滥
- 不是在线服务：没有账号、没有云同步
- 不是通用阅读器：只保留标题、一句解读和原文链接，不做全文抓取
- 不是聊天机器人：内置对话只用来问和总结今天的简报

## 为什么是 Meerkat

- **本地优先**：没有账号、没有遥测；密钥加密存在本机，数据就是一个 SQLite 文件，可备份可删
- **只讲变化**：48 小时窗口 + 打分 + 跨天去重，一期 15–24 条，不是信息流
- **领域 → 主题**：领域只在数据层分组，侧栏是扁平主题列表；新主题默认只带几个推荐源，不复制全部源
- **不会开天窗**：没接模型出"仅聚合"版，源不健康有看板、可替换

## 功能

### 每天一份简报

48 小时窗口内抓取、打分、去重，再由模型写成"三句话速览 + 分板块条目 + 今日一句"。
没有配置模型时自动降级为"仅聚合"版，不会空白。

### 领域 → 主题

侧栏是一份扁平的主题列表；全局导航集中在最左侧的常驻图标栏（今日、跟踪、搜索、历史、事实源、
视频解读、周回顾、实体、设置）。点主题即切换，`⌘1–9` 直接切。非今日页只在侧栏能提供主内容没有的
信息时才显示（跟踪筛选、最近搜索）；事实源、历史、设置、视频、周回顾、实体页直接使用全宽，
不重复放统计或入口。
**新建主题默认只带 8 个按语料推荐的源**，不再和别的主题全量重复。
首次启动还会预置一个 **Hacker News** 主题，只挂 HN 源；删除后不会复活。内置主题由 [topic-presets.json](resources/topic-presets.json) 声明，新增预置主题只改配置，说明见 [docs/TOPIC-PRESETS.md](docs/TOPIC-PRESETS.md)。

![加源时选归属主题](docs/assets/ui-source-topic-picker.png)

### 和昨天比

报头下方给出 `新增 / 有进展 / 没再提` 三个数，点开可看具体是哪几条。

### 搜索、历史简报与阅读状态

FTS5 全文检索（支持板块、源、时间筛选、高亮、排序）；历史简报按日期回看；
已读/收藏/隐藏都落库，简报里的条目按 URL 反查回条目 id。

### 源管理

源是全局的（健康度按源算），归属按主题多对多。源页显示连续失败与不稳定，给出替代源建议；
新增源时按领域分组勾选归属主题，并给一个可解释的规则推荐。设置里可以按主题搜索、勾选、
或用「✨ 按主题推荐」补源。源配置可以导出为 JSON，连主题归属一起带走；换机或新建主题时
导入即可（见 [docs/SOURCE-PACK.md](docs/SOURCE-PACK.md)）。

### 提示词试跑

保存风格前，可以先用主题最近的素材试跑：预览成稿，查看引用数、链接有效率、板块数，再打 1–5 星并写备注。

### 选材策略

每个主题可单独设置回看窗口（默认 48h）、候选上限、目标条数、参与板块和加权/压制关键词；下次采集或成稿生效，目标条数与板块会注入提示词。

### 评论与事件时间线

每条新闻都能评论。选中正文文字时还会浮出「用 agent 提问 / 跟踪」，带着选中内容直接进入对话，不用先点右下角。
在评论里 `@agent`，它会先分清你是想问一句、整理一次，还是要持续跟踪：

- **提问**：直接回答，不建跟踪
- **整理**：用本地同一事件的多篇报道生成一条时间线
- **跟踪**：`@agent 帮我盯着这件事`，之后有新报道会追加到评论串；首次跟踪会自动扩展中英文/换说法别名，英文报道也能命中；连续 3 次采集没有进展时会主动问你是否放弃，并支持系统通知
- **[有实质进展再告诉我](docs/WATCH.md)** 支持按条目和事件跟踪变化、等待特定条件、核对反证或只看周回顾。到「跟踪」查看最近材料、上次有效检查和未提醒的原因，也可以在「编辑提醒」里指定关键来源。
- **待看进展** 在「今日」按主题展示。关闭提示、切页、重启或重新成稿后仍可查看。可以逐条标为已看，后续更正会单独出现。

时间线：
分阶段、每条带来源、标出时间缺口与待确认问题。没配模型或模型输出不合法时，退回按日期整理的可读版本。

![评论里 @agent 整理的时间线](docs/assets/ui-item-timeline.png)

### 简报风格

在「设置 → 简报风格」中直接编辑提示词，可以先预览变量或用最近素材试跑。首次保存时，Meerkat 会把内置模板的修改存为本地副本并应用到当前主题。「恢复默认」会让当前主题重新使用内置模板，保留自定义风格及其历史版本。硬规则和链接校验仍由程序执行。

### AI 对话

右下角浮层（`⌘J`）：基于当天简报提问、总结，可切换已配置的供应商。每个主题每天一段会话，
上下文只带简报与历史消息，不重发原始素材。重排（把简报重新编排）留到 P2。

![基于当天简报的 AI 对话](docs/assets/ui-chat.png)

### 视频解读

指定一个 YouTube 博主（`@handle` 或频道链接），从最近 12 条里手动选一期，生成一份本地 Markdown：
值不值得看、带时间戳的核心观点、章节，以及完整字幕对话记录。只支持有字幕的视频，不做 ASR；
对话记录保留字幕原文，模型只负责摘要，不改写原话。报告可复制或导出到
`文档/Meerkat/视频解读/` 下的 Markdown 文件。

### 决策笔记与周回顾

在任意一条简报内容下可以写一句本地判断：这件事会改变什么、我准备做什么、什么信号说明我判断错了。
「周回顾」汇总过去 7 天的判断、跟踪进展、简报期数和无新条目的期数。
判断只存在本机 SQLite。

### 账号与登录

可选的 Supabase Auth（自带项目）：邮箱密码注册、GitHub OAuth；session 只在主进程持有，并用系统
密钥加密落盘。不登录也可以完整使用本地功能；**跨设备同步还未接入**，账号目前只建立身份。
配置步骤与桌面端回调流程见 [docs/AUTH.md](docs/AUTH.md)。

### 每日推送与邮件

设置页可以把每日简报推到飞书、Slack、Discord 或通用 webhook。有新增时发送速览，空稿会区分
「本期简报没有新条目」和覆盖不全。Webhook 地址只在本机 SQLite。也可以配置自己的 SMTP 把同样的
摘要发到邮箱；SMTP 密码走系统加密，不回传给界面。

### 手机阅读

今日简报页的「手机阅读」会启动一个临时局域网 HTTP 服务，带随机 token 和移动端适配的简报快照。
手机和电脑在同一 Wi-Fi 时打开链接即可；30 分钟后自动失效，点「停止」也会立即关闭。不上传任何内容。

### 实体

「实体」按公司和人物聚合档案，内置 OpenAI、Anthropic 等 40 个实体。除了匹配本地别名，
系统还会根据官方发布站点、官方 GitHub 仓库和明确的产品名称关联 OpenAI、Anthropic。
例如，标题只有版本号的 Claude Code 发布记录也能进入 Anthropic 时间线。这类关联用于检索，
不会将同一公司旗下不同产品的进展互相替代。

更新日志中的独立条目链接和 GitHub 发布标签会分别保留，即使发布日期和标题相同。
升级后首次启动会重建历史实体索引。旧记录中已经丢失的条目链接要等订阅再次返回原文才能补齐。
同一来源的历史记录能唯一对应时，原代表稿保留已有阅读和推送状态。

内容还会按规则打上融资/产品/裁员/监管/安全/研究/合作标签，
并给出本周 vs 上周的数量对比。事件卡可以进入独立事件页，里面有日期时间线、事件级判断，以及关联条目
已有的决策笔记。事件卡可以多选合并；事件页里可以勾选内容拆分为新事件，手动事件可以恢复自动；
任意事件可以一键转成现有「跟踪」story。事件页的「评论 / 时间线」使用独立的事件 thread；
事件判断会固定在评论面板顶部，也会进入 agent 上下文。事件级判断会出现在周回顾里。
实体支持本地新增、改名、改别名和删除；改别名会重建索引。

### 信任信号

每条内容底部有规则化的 **事实 / 推断 / 传闻** 标签；简报页顶部显示来源多样性、最大单源占比、
一个定义很窄的「无依据率」——没有 trace 来源证据的条目占比——以及句子级引用覆盖率。
点开「每句引用明细」，每条句子会绑定到具体来源；可选的 **语义核对（模型）** 会要求模型只从
候选 URL 中选择，并返回置信度和理由。它们用于提示核实，不冒充事实核查；定义与边界见
[docs/TRUST.md](docs/TRUST.md)。

### 升级提醒

启动时、窗口重新显示时以及运行期间每小时检查 GitHub 最新 Release（成功后 24 小时内不重复，
失败后约 1 小时重试）。有新版本时**左侧导航栏底部**出现一个带红点的下载图标；点开是一张紧凑的
更新卡片，含版本号、更新说明预览和匹配当前设备及架构的安装包；找不到匹配包时打开 Release 页。

点「下载安装包」会直接打开对应的 dmg / exe（仍由系统浏览器下载），应用内不会自动安装或替换。
macOS 两个包已签名并公证；Windows 安装包仍未签名。安装前退出 Meerkat：macOS 打开 dmg 把应用拖进
「应用程序」，Windows 运行安装包并在 SmartScreen 选「更多信息 → 仍要运行」。数据会自动迁移。
设置 →「关于」可以手动检查并展开完整说明。

### 导出

Markdown / HTML / PDF / 复制富文本，落在 `文档/Meerkat/`。

## 快速开始

### 环境

- Node 20+、pnpm 11
- macOS 或 Windows；原生模块首次安装时编译（better-sqlite3）

```bash
pnpm install
pnpm dev          # 开发（electron-vite）
```

打包：

```bash
pnpm build        # 只构建 out/
pnpm dist         # Windows NSIS 安装包（配置见 electron-builder.yml）
# macOS 本机验证可用：pnpm exec electron-builder --mac --dir
```

### 终端 / 脚本

同一份 SQLite 数据库不需要启动 Electron 也能读：

```bash
pnpm brief list --topic ai
pnpm brief show --topic ai --date 2026-11-16
pnpm brief export --topic ai --date 2026-11-16 --out ./brief.md
pnpm brief search "LangChain"
```

`list` / `search` 支持 `--json`；`--db` 可覆盖默认 userData 路径。CLI 只读打开数据库，
不跑迁移、不写库。

### 首次启动

首启引导只有一屏：选方向 → 立即生成第一份简报（约 1–2 分钟）。
缺失的主题会自动建出来并挂上推荐源；已有数据的库不会出现引导。
运行态会显示逐源进度；没接模型时，今日页会给一次「去设置接模型」的提示。
之后每天按排程自动跑；也可以在报头点「更新」手动触发。

### 三个容易踩的环境坑

1. **`ELECTRON_RUN_AS_NODE=1`** 会让 Electron 退化成纯 Node（报 `bad option: --no-sandbox`）。
   启动前清掉：`env -u ELECTRON_RUN_AS_NODE ...`
2. **better-sqlite3 必须按 Electron 的 ABI 重编**：`pnpm rebuild:native`（即
   `electron-builder install-app-deps`），否则启动即崩。
3. **国内网络**：Electron 二进制下不动时设 `ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/`；
   node-gyp 头文件设 `npm_config_disturl=https://npmmirror.com/mirrors/node/`。

完整复现步骤见 [docs/HISTORY.md](docs/HISTORY.md)。

## 使用

### 领域、主题、源

- 设置 →「领域」管理分组；「主题」按领域分组，每行有「选源」直达该主题的源列表
- 主题的源可以搜索、勾选，或用推荐；全部选中时会提示"会和别的主题重复"
- 源页「新增源」需要选类型/地址/层级/板块，并勾选要加入的主题

### 排程与手动运行

每个主题默认 08:30；错过会在 **6 小时内**补跑一次。设置页可改时间、
关掉定时、立即采集或取消。托盘菜单显示下次运行时间，跑完弹通知。

### 模型与密钥

- 供应商：DeepSeek、OpenAI、Anthropic（前两家走 OpenAI 兼容协议，Anthropic 走 Messages）
- 密钥按供应商分别加密保存在 `userData`（`secret.bin` / `secret-<provider>.bin`），
  也可以走环境变量 `DEEPSEEK_API_KEY` / `OPENAI_API_KEY` / `ANTHROPIC_API_KEY`
- 支持从本机 DeepSeek Harness 的凭据文件一键导入
- 成稿优先 DeepSeek → OpenAI → Anthropic；设置里可以覆盖某家的模型 id（模型下线不用改代码）

### 数据在哪

| 内容 | 位置 |
|---|---|
| 数据库 | `app.getPath('userData')/meerkat.db`（macOS `~/Library/Application Support/Meerkat`；Windows `%APPDATA%\Meerkat`） |
| 密钥 | 同目录下的加密文件 |
| 日志 | 同目录 `logs/main.log` |
| 导出 | `文档/Meerkat/` |

## 架构

```
renderer (React)  ──IPC──▶  main（Electron 组装）
                                │
                    app（用例：采集/成稿/对话）
                                │ 只依赖端口
                    core（domain / pipeline / policy / ports，纯逻辑）
                                ▲
              adapters（sqlite / sources / llm）实现端口
```

| 层 | 目录 | 职责 |
|---|---|---|
| core | `src/core` | 领域模型、打分与去重、提示词上下文、端口接口；不 import 任何适配器 |
| app | `src/app` | 用例：采集、成稿、推荐、诊断；只依赖 core 的端口 |
| adapters | `src/adapters` | SQLite 仓储、各类源抓取、OpenAI/Anthropic 协议、Composer |
| main | `src/main` | Electron 组装、IPC、排程、托盘、导出、密钥 |
| renderer | `src/renderer` | React 界面，只通过 `window.meerkat` 访问主进程 |

**数据模型（schema v5）**：`sources` / `topics` / `topic_sources` / `domains` / `items` /
`briefs` / `brief_items` / `domain_briefs` / `item_flags` / `chat_threads` / `chat_messages` /
`runs` / `settings`，迁移按 `PRAGMA user_version` 递增，只增不改。

**IPC 约定**：入参一律在边界用 zod 校验；长任务走事件推送进度；handler 返回 Result 形状，
不把异常抛给渲染层。仓储接口全部同步（better-sqlite3 本身同步）。

## 质量

| 项 | 现状 |
|---|---|
| 测试 | `pnpm test` 覆盖单元测试、界面交互、本地 HTTP 和脚本验收 |
| 类型 | `pnpm typecheck` 检查主进程、渲染进程和测试代码 |
| 构建 | `pnpm build` 通过；`pnpm dist` 产出 Windows 安装包 |
| 真机验收 | 每条功能都截图核对过，记录见 [docs/VERIFICATION-RESULT.md](docs/VERIFICATION-RESULT.md) |

常用命令：`pnpm dev` / `pnpm test` / `pnpm typecheck` / `pnpm build` / `pnpm dist` /
`pnpm brief`（终端读取/导出简报）/ `pnpm run-once`（采集一次）/ `pnpm compose-once`（成稿一次）/
`pnpm prep-schedule`（造排程数据）。

成稿命令会写入验收库，默认使用 `data/meerkat.db`。与桌面库分开使用。详见 [成稿验收与运行自检](README.md#quality)。

## 已知限制

- **Windows 安装包**：`electron-builder.yml` 已就绪，但 NSIS 安装包尚未在 Windows 本机验证
- **开发态菜单栏显示 Electron**：macOS 的应用名来自 `.app` 的 `Info.plist`，运行时改不了；
  打包后的 `Meerkat.app` 正常（Dock 图标已在开发态用 `app.dock.setIcon` 修正）
- **单实例**：多开只会唤起已有窗口，不支持并排
- **AI 对话非流式**：一次返回；重排功能在 P2
- **升级只提醒、不自动安装**：会按平台/架构打开对应安装包，仍需手动安装
- **macOS 分发需要 Developer ID**：未签名/ad-hoc 包可能被 AMFI 拒绝（见「下载」）

## 文档

| 文件 | 内容 |
|---|---|
| [PRODUCT.md](PRODUCT.md) | 用户、定位、产品约束 |
| [ARCHITECTURE.md](ARCHITECTURE.md) | 分层与接缝的完整说明 |
| [DESIGN.md](DESIGN.md) | 功能设计与数据流 |
| [docs/VISUAL-WORLD.md](docs/VISUAL-WORLD.md) | 视觉规范：色值、字号、版式规则 |
| [docs/AI-CHAT.md](docs/AI-CHAT.md) | AI 对话的设计与实现状态 |
| [docs/SOURCE-PACK.md](docs/SOURCE-PACK.md) | 源配置的导出/导入格式与规则 |
| [docs/DOMAIN-TOPIC-MODEL.md](docs/DOMAIN-TOPIC-MODEL.md) | 领域/主题两层模型的评估 |
| [docs/TOPIC-NAV.md](docs/TOPIC-NAV.md) / [docs/DOMAIN-PLACEMENT.md](docs/DOMAIN-PLACEMENT.md) | 领域导航的调研与取舍 |
| [docs/HARNESS.md](docs/HARNESS.md) | 本机 Agent harness 的调研（暂缓） |
| [docs/TODO.md](docs/TODO.md) | 待办、已知限制与工程债 |
| [docs/FEEDBACK.md](docs/FEEDBACK.md) | 反馈分级与修复流程 |
| [docs/VERIFICATION-RESULT.md](docs/VERIFICATION-RESULT.md) | 真机验收原始记录 |
| [docs/EVENT-TIMELINE.md](docs/EVENT-TIMELINE.md) | 条目评论与事件时间线（P0） |
| [docs/RELEASE.md](docs/RELEASE.md) | 发版流程与产物说明 |
| [docs/HISTORY.md](docs/HISTORY.md) | P1–P4 开发日志与实现细节（归档） |

## 开发约定

- **提交信息用英文**（标题命令式，正文解释为什么），代码注释、文档、界面文案用中文
  （由 `.githooks/commit-msg` 强制，启用：`git config core.hooksPath .githooks`）
- 提交前必须跑 `pnpm test` 与 `pnpm typecheck`；改了 UI 要截图核对，不只信类型
- 架构红线：`core` 不 import 适配器；`app` 只依赖 core 端口；`main` 负责组装
- 同一份逻辑只有一份实现（桌面「立即采集」与脚本共用同一个 `runCollect`）

## 许可证

[MIT](LICENSE) © 2026 husleng24
