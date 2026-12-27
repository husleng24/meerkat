# Meerkat

[English](README.md) · **简体中文**

**让你轻松看清任何领域的变化。**

Meerkat 是本地优先的桌面简报工具。它以五分钟扫读为目标，需要做决定时可以查官方原文、记录判断，并在周回顾里复查。

![侧栏：领域分组与主题列表](docs/assets/ui-two-level-sidebar.png)

> 查看 [v0.2.2 更新说明](docs/releases/v0.2.2.md)。[离线评测](docs/RECHECK-EVALUATION.md)检验固定样本上的行为，实际使用效果仍需[试用验证](docs/TRIAL.md)。

## 下载

请按设备选择 **v0.2.2** 安装包。其他版本见 [Releases](https://github.com/husleng24/meerkat/releases)。

| 平台 | 文件 |
|---|---|
| macOS（Apple Silicon） | [Meerkat-0.2.2-arm64.dmg](https://github.com/husleng24/meerkat/releases/download/v0.2.2/Meerkat-0.2.2-arm64.dmg) |
| macOS（Intel） | [Meerkat-0.2.2-x64.dmg](https://github.com/husleng24/meerkat/releases/download/v0.2.2/Meerkat-0.2.2-x64.dmg) |
| Windows（安装版） | [Meerkat-0.2.2-x64.exe](https://github.com/husleng24/meerkat/releases/download/v0.2.2/Meerkat-0.2.2-x64.exe) |
| Windows（便携版） | [Meerkat-0.2.2-portable.exe](https://github.com/husleng24/meerkat/releases/download/v0.2.2/Meerkat-0.2.2-portable.exe) |

两个 macOS 包均使用 Developer ID 签名并经 Apple 公证。Windows 包未签名，SmartScreen 可能显示未知发布者。请在安装前核对下载来源。

**从 v0.2.1 升级**会先备份本地数据库，再将结构从 v35 升至 v37。如需降级，请先[恢复兼容的副本](docs/RECOVERY.md)，切勿直接用 v0.2.1 打开升级后的库。

## 它是什么

- **本地优先的桌面简报工具**，档案保存在本机。生成前请查看[模型与密钥](#模型与密钥)。
- 面向每天只有 5 分钟、想知道"这个领域今天真正变了什么"的人
- 按「领域 → 主题」组织：一个领域是一组主题，一个主题有自己的源、排程和简报
- **AI 只是默认示例**（默认源与提示词为它调过）；领域/主题/源模型是通用的，时装、芯片、政策
  加好源后走同一套流程

## 如何使用

- **本地档案**。简报保存在本机 SQLite，本地使用无需账号。可选登录目前只验证身份，不同步数据。详见[恢复说明](docs/RECOVERY.md)。
- **选材**。默认回看 48 小时，按评分和跨天去重筛选，目标每期 15–24 条。可按主题调整范围。
- **依据**。可以查原文、针对简报、条目或事件提问并记录判断。没有模型密钥也能读聚合简报、跟踪产品。

## 功能

### 每天一份简报

48 小时窗口内抓取、打分、去重，再由模型写成"三句话速览 + 分板块条目 + 今日一句"。
没有配置模型时自动降级为"仅聚合"版，不会空白。

### 领域 → 主题

侧栏是一份扁平的主题列表；全局导航集中在最左侧的常驻图标栏（今日、跟踪、搜索、历史、事实源、
视频解读、周回顾、实体、设置）。点主题即切换，`⌘1–9` 直接切。跟踪和搜索页的侧栏分别显示
筛选条件和最近搜索。设置按「简报」「应用」「帮助」分组，窄窗口用下拉菜单切换分类。
事实源、历史、视频、周回顾和实体页使用全宽。
**新建主题默认只带 8 个按语料推荐的源**，不再和别的主题全量重复。
首次启动还会预置一个 **Hacker News** 主题，只挂 HN 源；删除后不会复活。内置主题由 [topic-presets.json](resources/topic-presets.json) 声明，新增预置主题只改配置，说明见 [docs/TOPIC-PRESETS.md](docs/TOPIC-PRESETS.md)。

![加源时选归属主题](docs/assets/ui-source-topic-picker.png)

### 与上期对比

「上期未列出 / 再次提及 / 本期未列出」按相同链接或相似标题对照两期清单。标题和链接同时改变时可能漏配。确认事件是否有新进展还需核对来源。

### 从产品发布到决定是否重测

1. 首份简报下方或「跟踪」页点「跟踪产品」。选择 Claude Code 或 Codex CLI 和一个主题，预览官方来源、检查范围与频率，确认后随主题采集。
2. 「今日」按正式发布时间提示最新一版，展开同批其他版本可看原文。在「跟踪 → 复核与记录」填写在用版本，还能单独列出本地可查的更高数字版本。
3. 默认仅合并版本。Claude Code 可核对 MCP 服务器技能或事件订阅是否已正式开放。自填部署环境和重测条件须手工核实。证据不足时查看最近完整检查并「重新检查主题」。个人条件不改变发版提醒频率。
4. 有官方依据后可记录「安排重测」「继续等」或「无需处理」及原因。「标为已看」只清掉这条待看提示。处置不会触发实际测试或升级。已看、同批展示或用于决策的版本发生明确更正时仍会单独提示。
5. 展开「复制公开说明」先看预览。默认只复制公开材料和核对提示，勾选后才附上上次处置与私人判断。复制只写入剪贴板。更多场景见[跟踪说明](docs/WATCH.md)。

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

在简报条目下写下影响、下一步或可能推翻判断的信号。「周回顾」按北京时间汇总含今天在内七天的内容和事件判断、简报期数、无新增期数、跟踪进展及产品处置。可回看当时的条件、原文、更正和当前待核事项，返回跟踪继续复核。

### 账号与登录

本地使用无需登录，**简报和设置不会跨设备同步**。如需邮箱或 GitHub 登录，在「设置 → 账号 → 配置 Supabase」
中连接自己的项目。会话只由主进程持有，使用系统密钥加密保存。
配置步骤与桌面端回调流程见 [docs/AUTH.md](docs/AUTH.md)。

### 每日推送与邮件

启用 Webhook 或 SMTP 后，定时简报按渠道发送主题名、日期、速览（可能含来源链接）或覆盖情况。建议使用 HTTPS，明文 HTTP 会暴露地址和摘要。

从「今日 → 查看交付记录」或「设置 → 每日推送 → 定时简报交付记录」查看结果。每个主题每个渠道保留最近 90 期，手动生成和测试发送不计入。外发失败不影响已保存的简报和另一渠道。

- 在「待处理」筛选中，待发送可点「发送原期」，明确失败可点「补发」。只发送所选渠道的原期摘要。原渠道停用或目标变更时会阻止补发。
- Webhook 请求限时 15 秒，SMTP 单次发送最长 45 秒。超时或中断后若显示「结果未知」，先查收件端，确认可能重复后再点「核对后补发」。已接受表示渠道返回了回执，实际送达仍需查收。

Webhook 地址经系统加密后存入 SQLite，设置页只显示指纹。留空保留原地址，填新地址可替换，也可明确清除。旧版明文在密文回读解密一致后才清除。迁移失败时暂停发送，解锁系统密钥后可重新读取配置。旧备份可能含明文，请勿外传，必要时更换机器人地址。

SMTP 仅接受单个收件人邮箱，请勿附带姓名。勾选直接 TLS 时从连接开始加密，否则要求服务器支持 STARTTLS。密码单独加密保存。更换主机、用户名或[恢复副本](docs/RECOVERY.md)后密码版本不匹配时，请重新填写密码。

### 手机阅读

今日简报页的「手机阅读」会启动一个临时局域网 HTTP 服务，带随机 token 和移动端适配的简报快照。
能连接本机且持有链接的人可通过明文 HTTP 查看该期快照。只在可信网络使用，30 分钟后自动失效，点「停止」也会立即关闭。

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

点「下载安装包」通过系统浏览器下载。升级前从托盘退出 Meerkat，再手动安装。签名及平台验收情况以相应版本的发布记录为准。在「设置 → 关于与反馈」可手动检查并展开完整说明。

### 导出

Markdown / HTML / PDF / 复制富文本，落在 `文档/Meerkat/`。

## 快速开始

### 环境

- 建议与 CI 一致，使用 Node 24 和 `package.json` 指定的 pnpm 11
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

首启在一屏内选择一个方向，查看来源预览和密钥说明，然后点「生成第一份简报」或跳过。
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

- 打开「设置 → 主题与领域」，点击「选事实源」调整主题来源，点击「管理」改名、编辑重点或删除主题
- 展开列表下方的「管理领域」可调整分组
- 主题的源可以搜索、勾选，或用推荐；全部选中时会提示"会和别的主题重复"
- 源页「新增源」需要选类型/地址/层级/板块，并勾选要加入的主题

### 排程与手动运行

每个主题默认 08:30 运行，错过会在 **6 小时内**补跑一次。在「设置 → 每日排程」改时间或关闭定时，
在「运行与导出」立即采集或取消。托盘菜单显示下次运行时间。

普通来源 HTTP 请求每次尝试默认限时 25 秒，模型请求每次限时 180 秒，包括读取正文。整轮可能包含多个请求或重试。模型超时或正文卡缺少有效引用时保留已有简报，当天无旧稿时只生成本地预览，不外发。单个主题失败后继续其他主题，主动取消会停止本轮后续主题。

### 模型与密钥

- 供应商：DeepSeek、OpenAI、Anthropic（前两家走 OpenAI 兼容协议，Anthropic 走 Messages）
- 密钥按供应商分别加密保存在 `userData`（`secret.bin` / `secret-<provider>.bin`），
  也可以走环境变量 `DEEPSEEK_API_KEY` / `OPENAI_API_KEY` / `ANTHROPIC_API_KEY`
- 每家先读加密文件，再读环境变量。DeepSeek 最后还会自动读取 `~/.dsh/.credentials.yaml`，无需手动导入。清除本机密钥后，其他来源仍可能生效。
- 成稿优先 DeepSeek → OpenAI → Anthropic；设置里可以覆盖某家的模型 id（模型下线不用改代码）

采集会访问所选来源，检查更新会访问 GitHub。检测到可用密钥时，首份简报也可能自动向模型服务发送主题、提示词、候选标题、摘要、链接、来源、时间和评分。提问会发送问题、近期对话和相关内容，**事件问答还会发送该事件的个人判断**。解读视频、梳理时间线和核对引用可能发送字幕、相关报道或引用片段。没有账号和可用密钥也能采集、阅读聚合简报、写判断和回顾。

反馈与诊断文件仅在本机生成，反馈需勾选后才附诊断摘要。自动脱敏主要针对已知格式，分享前请自行核对文字、名称和日志。

### 数据在哪

| 内容 | 位置 |
|---|---|
| 数据库 | `app.getPath('userData')/meerkat.db`（macOS `~/Library/Application Support/Meerkat`；Windows `%APPDATA%\Meerkat`） |
| 升级前副本 | 同目录 `meerkat.db.backups/` |
| 凭据 | 模型密钥和 SMTP 密码分别加密存文件，Webhook 地址加密存入数据库 |
| 日志 | 同目录 `logs/main-YYYY-MM-DD.log` |
| 导出 | `文档/Meerkat/` |

仅在已有数据库需要升级结构时自动生成经校验的副本，最多保留最近三份。备份失败会停止升级。恢复前从托盘退出并保留整个数据目录，切勿混用不同副本的数据库和 WAL 文件。恢复会回到备份时刻，请先离线核对近期判断和发送记录，再联网。详见[恢复步骤](docs/RECOVERY.md)。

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

**主要数据表**包括 `sources` / `topics` / `topic_sources` / `domains` / `items` /
`briefs` / `brief_items` / `domain_briefs` / `item_flags` / `chat_threads` / `chat_messages` /
`runs` / `settings` 等。[迁移定义](src/adapters/store-sqlite/schema.ts)决定支持的 `PRAGMA user_version`。

**IPC 约定**：入参一律在边界用 zod 校验；长任务走事件推送进度；handler 返回 Result 形状，
不把异常抛给渲染层。仓储接口全部同步（better-sqlite3 本身同步）。

## 质量

| 项 | 现状 |
|---|---|
| 测试 | `pnpm test` 覆盖单元测试、界面交互、本地 HTTP 和脚本验收 |
| 类型 | `pnpm typecheck` 检查主进程、渲染进程和测试代码 |
| 构建 | `pnpm build` 构建应用，`pnpm dist` 用于 Windows 打包 |
| 跟踪与复核 | [固定样本与回放](docs/RECHECK-EVALUATION.md)覆盖同批多版、适用范围、更正和重复检查 |
| 真机验收 | 按版本和平台查阅[验收记录](docs/VERIFICATION-RESULT.md)及[安装检查要求](docs/RELEASE.md) |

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
