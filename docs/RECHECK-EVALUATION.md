# 产品跟踪与条件复核的离线验收

2026-12-26 在隔离 SQLite 库运行。评测使用公开发布元数据、少量发布说明和合成用例，不接触个人档案、模型或真实通知渠道。这里的“提醒”指用例产生的提醒对象。操作系统显示、点击和用户阅读需要分别验收。

## 本轮开发评测与默认路径

**本轮独立首测未达标，桌面端沿用 v0.2.2 的判断规则。** 已移除候选模块和调用入口。开发集的改进只计作 B2 实验。用户仍会在下表四种明确公告上看到“尚未证实”，需要通过原文自行核对。新增的手选依据和决策记录不改变自动判定。独立样本、首次结果和两版复跑方式见[独立评测留档](verification/next/b3/)。

修改规则前，在 `v0.2.2`（`6b82257`）执行[上轮 24 例](verification/0.3.0-rc.1/holdout.ts)，输出与[首次结果](verification/0.3.0-rc.1/first-run.json)逐字节相同。独立评测者冻结新材料后，才在旧 24 例及新增开发集上调整规则。旧样本、预期和首次结果全部保留。

| 检查 | 当前默认路径 | 已隔离候选 |
|---|---|---|
| B1 · 12 周回放 | 346 条记录，93 个正式版，78 次提醒，15 个同批早期版本保留，重放无重复 | 同一组回放通过 |
| B1 · 旧声明回归 | 20/20、15/15、18/18 | 三组均通过 |
| B2 · 旧 24 例 | 命中 4/8，漏判 4/8，误判满足 0/16。16 条反例均为未知 | **实验**命中 8/8，漏判 0/8，误判满足 0/16。14 条未知，15、24 两条标为反证 |
| B2 · 最小配对 | 分开评估，不将实验成绩计入默认路径 | **实验**四个正例均引用对应版本的原句，四个反例均未知，误判满足 0/4 |
| B4 · 56 例生产采集路径 | 条件命中 12/12，误判满足 0/44。提醒命中 50/50，误报 0/6，重复 0/56 | 只做过直接写入回归，未在候选上跑完整的 56 例采集 |

### 四条漏判与最小反例

| 旧编号 | 首次偏离契约的位置 | 反例只替换这一处 |
|---|---|---|
| 02 | 整行匹配把正式开放后的用法说明也算进谓语，导致声明匹配失败 | “现已”换成“尚未” |
| 04 | 主体未识别 `supplied by`。结束预览和面向所有用户的范围跨句，单句匹配也无法覆盖 | `everyone` 换成 `invited testers only` |
| 05 | 只识别名词“事件订阅”，漏掉“订阅……发出的事件”的动宾结构。无需开启实验开关也需要结合语气判断 | “所有用户”换成“仅受邀用户” |
| 08 | 范围仅接受 `all users`，不能识别明确指定 Claude Code 全体用户的措辞 | `has reached` 换成 `has not reached` |

候选按功能、阶段、范围和上下文核对，保留连续原句，跨句时连同主语一起引用。开发中曾把示例、计划和后续范围限制误判为正式开放，因而补充了相应反例。最终[开发回归](../scripts/experimental/recheck-statements.test.ts.fixture)共 63 项通过，覆盖上述最小配对、否定撤回、主动与被动撤回、同版冲突、时间相同和乱序等情况。10 条撤回用例在两种输入顺序下均引用撤回句。这些结果只说明候选在参与开发的样本上的表现，无法估计实际召回率或用户节省的时间。

### 复跑及隔离证据

从仓库根目录运行。复跑候选需要本地已有 `v0.2.2` 标签、Git、tar 和已安装的项目依赖。

```sh
pnpm exec vitest run tests/recheck-isolation.test.ts tests/product-replay.test.ts tests/product-recheck-evaluation.test.ts tests/product-recheck-collect.test.ts tests/product-recheck-holdout.test.ts tests/product-recheck-validation.test.ts tests/review-product.test.ts tests/production-journey.test.ts tests/product-flow.test.ts tests/product-releases.test.ts
pnpm exec tsx scripts/evaluate-rechecks.ts
pnpm exec tsx scripts/evaluate-declarations.ts
node scripts/experimental/replay-rechecks.cjs
pnpm build
node scripts/experimental/verify-default.cjs
```

- [默认路径回归](../tests/recheck-isolation.test.ts)逐例比较旧 24 例的结果、理由、标签、链接和原句，并检查应用源码没有实验入口。上述 10 个测试文件共 88 项通过。单元测试无需预先构建。
- [实验复跑](../scripts/experimental/replay-rechecks.cjs)从标签取出基线和原始开发材料，仅在临时目录应用[封存补丁](verification/next/b3/candidate.patch)，校验三个领域文件的 SHA-256，运行原样保留的开发测试，结束后清理临时目录。无须切换工作区或启用应用开关。
- [构建检查](../scripts/experimental/verify-default.cjs)核对 Electron Builder 的文件范围、主进程内的默认规则和资源内容。本轮检查了 116 个打包输入，未检出实验规则或入口。此项覆盖构建文件与打包配置，安装后各平台行为需另行验收。

以下保留上轮评测记录与复现说明。

## 复现

```sh
pnpm exec tsx scripts/evaluate-rechecks.ts
pnpm exec vitest run tests/product-replay.test.ts tests/product-recheck-evaluation.test.ts tests/product-recheck-collect.test.ts tests/product-flow.test.ts tests/product-releases.test.ts
```

第一条命令直接写入发布记录，逐例列出编号、验收情形、预期和实际结论、引用版本、证据检查、两轮处理的提醒与复核结果。失败时进程以非零状态退出。第二条命令包含从 HTTP 响应开始的同批 56 例生产采集验证，以及历史回放、持久化、提醒和周回顾流程。

## 12 周发布回放

[离线测试](../tests/product-replay.test.ts)只替换 HTTP。读取[回放页](section-research/PRODUCT-REPLAY.html)内嵌的 346 行原始元数据，按检查时点提供当时已发布的列表、分页和单条复查响应。在同一主题预览并确认两个产品，经过官方来源适配器、正式采集、SQLite、跟踪与提醒用例。时间窗为北京时间 2026-09-28 08:30 之后，至 2026-12-21 08:30 含该时刻，每日一次。再次传入相同批次不会产生新提醒。

| 产品 | 记录 | 预发布 | 正式版 | 提醒 | 同批较早正式版 | 多版批次 |
|---|---:|---:|---:|---:|---:|---:|
| Claude Code | 60 | 0 | 60 | 51 | 9 | 8 |
| Codex CLI | 286 | 253 | 33 | 27 | 6 | 3 |
| 合计 | 346 | 253 | 93 | 78 | 15 | 11 |

84 个检查日中有 55 天产生提醒。逐条比较 93 个正式版链接，包含在 78 份提醒的证据中且各出现一次。每批第一项为按正式发布时间选中的版本。15 个同批早期版本保留原文，仍只有最新一版单独提醒。采用记录抓取时的预发布标记，无法还原过去的页面顺序、删除记录或真实投递。

## 56 个固定案例

[评测程序](../scripts/evaluate-rechecks.ts)为每例启用独立产品跟踪，通过 `recordReleases` 直接写入发布记录，调用正式的跟踪和条件复核用例，再以新的批次重复相同材料。这条回归保留原有断言，结果 56/56。

**B4 另走完整生产采集路径。** [采集测试](../tests/product-recheck-collect.test.ts)复用原 56 例、日期和预期，每例使用独立 SQLite 内存库。只替换 HTTP，按对应官方仓库的发布接口返回原记录，连续两轮经过 `runCollect`、`fetchSource`、持久化、`refreshStories` 和 `recheckEvidence`，共 112 次采集。第 10 例保留第一页的有效公告，用响应头指向下一页，第二页请求返回 HTTP 503。两轮均保留第一页记录、显示检查缺口，不推进完整检查时间，不发提醒。

每例分别核对两轮结论、目标引文与提醒。第二轮对照完整判断对象，核实未新增提醒及进展记录。下表为当前默认路径的完整采集结果，与直接写入回归使用同一批材料，两组分母不相加。

| 观察项 | 分母 | 结果 |
|---|---|---|
| 条件命中、漏判 | 应当显示满足条件的 12 例 | 命中 12/12，漏判 0/12 |
| 误判满足条件 | 应显示尚未证实、手工核实、反证或仅合并版本的 44 例 | 误判 0/44，含测试阶段和证据不足的严重误判为 0 |
| 产品发版提醒 | 应提醒 50 例，应静默 6 例 | 命中 50/50，漏报 0/50，误报 0/6 |
| 再次采到相同材料 | 56 次独立重查 | 重复提醒 0/56 |

编号 1–10 取自历史案例，其余使用合成陈述、范围、缺口或发布顺序。首次运行有两个严重误判，英文和中文的下一行都限定为测试（20、21）。另有一个反证引用指向正面陈述（55）。修复后把无项目符号的续行作为同一陈述核对，并将反证指向否定句。保留这三例，防止回归。

[连续操作测试](../tests/product-recheck-evaluation.test.ts)另用 HTTP 替身模拟预发布转正、缺页、恢复时乱序和重复、手填非交互限制、官方撤回、迟到旧稿。用例不计入上述 56 例。每次产品发布是否提醒与用户条件是否满足分别判定。

模拟用户依据同批早期版本安排重测后，该版本离开列表。按编号轮查发现官方撤回时只产生一次更正，原重测记录保留当时的依据。另一次模拟同时撤回仅存历史的 337、以往决策引用的 347 和同批展示的 349，只有后两版产生独立更正，共用一次提醒。重复采集无新增提醒，随后更新的 351 仍可单独提醒。

## 核对材料

以下日期为北京时间。链接可查官方说明，原始 UTC 时间和 ID 与回放文件逐条校验。仅 2.1.349 和 2.1.353 使用对应说明的短句，其他正文依据[蓝图](PRODUCT-BLUEPRINT.md)概述，模拟的缺页、转正和撤回不代表当时发生过这些事件。

| 日期 | 官方记录 | 验收依据 |
|---|---|---|
| 11 月 25 日 | [2.1.332](https://github.com/anthropics/claude-code/releases/tag/v2.1.332) | MCP 服务器技能测试 |
| 12 月 5 日 | [2.1.337](https://github.com/anthropics/claude-code/releases/tag/v2.1.337) | 测试期间修复 |
| 12 月 15 日 | [2.1.347](https://github.com/anthropics/claude-code/releases/tag/v2.1.347) | 云端测试范围调整 |
| 12 月 17 日 | [2.1.349](https://github.com/anthropics/claude-code/releases/tag/v2.1.349)、[2.1.350](https://github.com/anthropics/claude-code/releases/tag/v2.1.350)、[2.1.351](https://github.com/anthropics/claude-code/releases/tag/v2.1.351) | 最新为 351，349 的 MCP 事件订阅仍属可选测试。同批三版的证据在标记已看后仍可从周回顾打开 |
| 12 月 19 日 | [2.1.353](https://github.com/anthropics/claude-code/releases/tag/v2.1.353) | 支持 MCP 服务器技能正式开放。尚无证据说明非交互模式可用 |

## 独立抽测与回归的区别

每组先固定样本和预期，只比较是否应当判为满足条件。跨组使用的规则版本不同，不能把它们加总当成同一次测量。这些合成样本直接调用条件判断，不经过发版提醒链路。重复提醒率看上面的 56 次重查。

| 组别 | 首次命中 | 首次漏判 | 首次误报 | 本候选版的用途和结果 |
|---|---:|---:|---:|---|
| [第一组 20 例](../tests/product-recheck-holdout.test.ts) | 4/5 | 1/5 | 0/15 | 转为回归，20/20 |
| [第二组 15 例](../tests/product-recheck-validation.test.ts) | 2/5 | 3/5 | 0/10 | 转为回归，15/15 |
| [第三组 18 例](../scripts/evaluate-declarations.ts) | 0/6 | 6/6 | 0/12 | 转为回归，18/18 |
| [最终独立抽测 24 例](verification/0.3.0-rc.1/holdout.ts) | **4/8** | **4/8** | **0/16** | 保留首次结果，20/24，未据此调整规则 |

前两组首次共有 4 条正例漏判，涉及中文功能名称、附使用指南和两项公告并列。第三组的全套餐声明、同义功能名及中文动词前置全部漏判。随后将功能名称、完整开放断言和适用范围分开核对，仍要求同一条声明明确指向目标功能。新增回归也检查公告前的内测限定，以及用别名撤回时不能沿用旧结论。以上三组参与了修正。

**独立抽测的限制**　[首次运行原始结果](verification/0.3.0-rc.1/first-run.json)中，02、04、05、08 都返回了“尚未证实”。漏判包括中文开放声明后接说明、结束预览后全员可用的多句公告、中文订阅动作和全体 Claude Code 用户的英文限定。命中的 01、06、07 复用了同一句型。16 个反例都保留为未知，未把测试版或证据不足误报成满足，也不能由此断言能准确识别每条反证。

采用时保留正式版提醒和原文入口，条件判断只辅助复核。下一轮应另取未经调试的官方说明，分别核对适用范围、漏判和反证分类。发现把测试版或缺失证据判为满足时，暂停相应的自动结论。不可据此估算真实召回率或节省的时间。

```sh
pnpm exec vitest run tests/product-recheck-holdout.test.ts tests/product-recheck-validation.test.ts tests/review-product.test.ts
pnpm exec tsx scripts/evaluate-declarations.ts
node --import tsx docs/verification/0.3.0-rc.1/holdout.ts
```

最后一条只输出测量结果。首次样本序列化后 SHA-256 为 `5ac1a3538e20263691fcd7cf0e8ef13f012357e6fed8186958b53ea6125493df`，执行时 `src/core/domain/recheck.ts` 为 `ae411214e3680ff2613c91fc23a33a1dded71c2f38c370b9197ba7e00177c057`。
