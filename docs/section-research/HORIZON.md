# Horizon 深度调研｜一份可定制的日报，能替读者省掉哪些判断？

2026-12-27 · 调研对象 [Thysrael/Horizon](https://github.com/Thysrael/Horizon) · 产品与工程研究 · 对 Meerkat 的建议待验证

**结论**　Horizon 最有价值的设计，是允许不同材料按不同标准竞争读者的时间。同一份日报里，突发新闻要有变化，长文要有值得带走的经验，模拟飞行玩家关心某个扩展包能否在自己的平台使用。社区已经把最后一种需求做成了随软件发布的规则包。[正式版说明](https://github.com/Thysrael/Horizon/releases/tag/v2.0.0) · [模拟飞行贡献](https://github.com/Thysrael/Horizon/pull/246)

**真正的难点出现在排版之前。** 本次用 Horizon 自己的筛选函数回放 25 期公开日报，假设每天最多看三条，只按分数选，75 个位置中有 69 个给了科技新闻，科技博客只占 2 个。把科技新闻限制为每天两条后，博客获得 13 个位置，但有 4 个位置空着。读者愿意看多少、哪些栏目不能漏、能不能接受留白，都需要独立表达。下文给出原始样本、对照和限制。[公开归档](https://github.com/Thysrael/Horizon/tree/670c224114a941c933910d1c4b8b2e7a9c4c7fc3/_posts) · [筛选函数](https://github.com/Thysrael/Horizon/blob/adff6117df6539c257cfd2233d6a3477e657a52d/src/processing/filtering.py#L26-L85)

**给 Meerkat 的决定建议**　保留五分钟复核和既定真人试用。先在离线材料上验证“为什么这条没出现”，同时保护发布、撤回和适用条件的原始证据。暂缓扩充信源市场、自动选稿模型和新投递渠道。现阶段最有价值的对照是同一批材料下，哪种阅读方式让人更快发现会改变自己决定的那一条。[本地路线图](../ROADMAP.md) · [现有试用设计](../TRIAL.md)

## 一、读者到底在使用什么

Horizon 是一套能自托管的 Python 日报工具。用户决定看哪些来源、按什么标准筛选、最后在哪里读。作者提供三种可以独立使用的东西，分别解决阅读、配置和运行问题。

| 入口 | 用户能完成什么 | 还要自己解决什么 |
|---|---|---|
| [公开日报](https://thysrael.github.io/Horizon/) | 直接读一份做好的样刊，按栏目、分数定位原文、背景和社区讨论 | 样刊展示发布者的选择。私人信源和个人条件需要另行配置 |
| [社区网站](https://www.horizon1123.top/) | 找来源，参考分类和标签，贡献来源 | 目录收录不保证源可用，也不保证符合个人判断标准 |
| [开源项目](https://github.com/Thysrael/Horizon/blob/v2.0.0/README.md#quick-start) | 通过向导、命令行或助手配置自己的日报，保留本地文件，选择推送方式 | 提供模型与运行环境，处理部分源的访问条件、定时运行和失败恢复 |

### 两类有证据的使用方式

- **领域追踪者。** 模拟飞行贡献者报告用 9 个 RSS 源和 2 个 subreddit 制作三语日报。其规则要求区分产品预告、实际发售、兼容平台、收费方式和对玩家的影响。它解决的是“一款插件发布了，我用的模拟器版本能用吗”。这套规则已合并，并随 v2 分发。[贡献者说明](https://github.com/Thysrael/Horizon/pull/246) · [实际写作要求](https://github.com/Thysrael/Horizon/blob/v2.0.0/profiles/flightsim-news/enrichment.md)
- **维护自己信息流的人。** 同一位贡献者另做了本地控制台 MastHead，记录每条被采用、合并、限额或排除的原因，并支持不重新请求模型的阈值回放。这说明维护者有调试筛选的需求。它属于第三方作品，不能计入上游的原生界面，也不能把这两个案例当作两位独立用户。[展示与集成方式](https://github.com/Thysrael/Horizon/discussions/245)

另一位用户在 11 月 3 日分享了一次失败体验。扩大公共预设的抓取范围后，590 条去重材料产生 100 条中文条目。他认可规则容易改，但仍要大量阅读，遇到跨栏目重复、时间判断错误和原材料很少却写出长篇解读的情况。这个样本早于正式 v2，只能用来提出检验问题，无法推算现版准确率、费用或留存率。[用户复盘及作者回复](https://github.com/Thysrael/Horizon/discussions/192)

**适合程度取决于谁愿意维护规则。** 对于愿意挑源、定期修正偏好的人，日报能替代每天逐个翻看网站的第一遍工作。对于只想知道“我的版本现在能否开这个功能”的人，仍需自己核实版本、可用范围以及后来有无撤回。这是根据上下游职责作出的产品判断。

## 二、版本、社区和演进方向

| 证据基线 | 本次核对结果 | 使用边界 |
|---|---|---|
| [v2.0.0](https://github.com/Thysrael/Horizon/releases/tag/v2.0.0) · `a7f7774` | 12 月 24 日发布。核心变化是开放领域规则，支持按规则分组、历史检索、多模型回退和 Agent Skill | 以发布标签判断正式能力。升级前核对旧配置和旧运行中间文件 |
| [主分支](https://github.com/Thysrael/Horizon/tree/adff6117df6539c257cfd2233d6a3477e657a52d) · `adff611` | 截至快照比标签多 84 次提交，按标题前缀有 49 次修复、7 次功能提交。新增 [GitHub Trending](https://github.com/Thysrael/Horizon/commit/0d9bbdb68ed4cbcfc190f90a72e7e7d221ecdeac) 和 [Bluesky](https://github.com/Thysrael/Horizon/commit/9f9b2c4abe8d275c3c584218caf52f212a89a70c) | [项目版本字段](https://github.com/Thysrael/Horizon/blob/adff6117df6539c257cfd2233d6a3477e657a52d/pyproject.toml#L1-L7)仍为 2.0.0。部署时需要记录提交号 |
| [发布站点](https://github.com/Thysrael/Horizon/tree/670c224114a941c933910d1c4b8b2e7a9c4c7fc3/_posts) · `670c224` | 归档共 450 个 Markdown 文件，其中中文 294、英文 153、未标语言 3。最后一份带 en 后缀的文件日期为 7 月 30 日 | 文件数含多语言，不能当作天数。历史日报不一定由现在的代码或示例配置生成 |

[版本差异](https://github.com/Thysrael/Horizon/compare/v2.0.0...adff6117df6539c257cfd2233d6a3477e657a52d)显示，近期工作还覆盖 [GitHub 分页中断](https://github.com/Thysrael/Horizon/commit/0ca9fe989baa0fd8433709d9e5f45d600798c503)、[Reddit 无入选结果时的回退](https://github.com/Thysrael/Horizon/commit/baa2f1a376e20907a5451dadeb069a427c76d268)和 [OpenBB 日期边界](https://github.com/Thysrael/Horizon/commit/2251735290f447c6d71d17c706a03aececfd5609)。维护多类来源的长期工作量，有相当一部分来自“能拿到数据，但时间或过滤语义变化”这类问题。49 是按提交标题统计的次数，不能直接换算成独立缺陷数。

### 社区开始同时积累来源和判断标准

截至调研日，[仓库](https://github.com/Thysrael/Horizon)约 1.98 万星、2,700 个派生仓库，采用 [MIT 许可](https://github.com/Thysrael/Horizon/blob/adff6117df6539c257cfd2233d6a3477e657a52d/LICENSE)。固定主分支的 538 次提交中，510 次非合并提交有 91 个不同作者名，其中 Thysrael 占 306 次。作者名未做身份归并，提交量只描述维护分布。没有可核验的活跃安装数、付费率或留存数据。

1. **信源目录已经能用。** 实际读取[公开预设接口](https://horizon1123.top/api/presets)，11 个分类共 89 条配置，包括 RSS 54、Reddit 23、GitHub 仓库 7、用户 2、Telegram 2、Hacker News 1。按配置行计数，没有逐源请求。向导优先读取接口，失败可退到仓库内的预设文件。[读取与转换逻辑](https://github.com/Thysrael/Horizon/blob/adff6117df6539c257cfd2233d6a3477e657a52d/src/setup/presets.py#L18-L146)
2. **判断标准已经能贡献。** 作者在[规则征集](https://github.com/Thysrael/Horizon/discussions/148)中请领域使用者提供正反例，随后出现模拟飞行规则并正式发布。贡献者可以共享“如何评价一篇文章”，使用者保留自己的来源、密钥、阈值和篇幅。这比只共享订阅列表多了一层可复用经验。[规则目录](https://github.com/Thysrael/Horizon/tree/v2.0.0/profiles)
3. **按使用数据推荐来源仍需核实。** [HorizonHub 设计稿](https://github.com/Thysrael/Horizon/blob/adff6117df6539c257cfd2233d6a3477e657a52d/docs/horizon-hub-design.md)设想聚合使用统计和评分、评估信噪比并推荐信源。本次验证了目录接口和客户端读取，未验证跨用户数据回传、动态质量排序或推荐增益。不同领域的 7 分含义不一，直接汇总平均分还会混入用户偏好。

**对发展方向的判断**　最有依据的是领域规则和信源社区继续扩展。第三方控制台让“可解释筛选”出现需求信号。完整托管服务、付费市场及推荐效果目前都缺少证据，不能当作承诺的路线图。

## 三、公开日报实测，读者最后看见了什么

选取 [gh-pages 固定快照](https://github.com/Thysrael/Horizon/tree/670c224114a941c933910d1c4b8b2e7a9c4c7fc3/_posts)中 12 月 1 日至 27 日所有中文日报。25 期均有可核对的页首计数，正文标题数与入选数逐期相等。24 日和 26 日没有相应文件，原因未知。这段时间跨越 v2 发布日，测的是公开阅读体验，不能当作新版上线前后的效果对照。

### 实际产出

| 观察项 | 实测结果 | 读者能据此判断什么 |
|---|---|---|
| 资讯量 | 页首合计 967 条，刊出 272 条，占 28.1%。每期中位数 12 条，范围 4–19 条 | 数量缩减明显。没有未入选原文，无法测漏报和召回。967 也不能当成唯一事件数 |
| 栏目分布 | 科技新闻 221 条，覆盖 25 期。科技博客 34 条，覆盖 19 期。财经新闻 17 条，覆盖 11 期 | 栏目长期供给不均。仅设全局条数上限，容易挤掉低频领域 |
| 发现渠道 | Hacker News 125，Telegram 73，RSS 71，GitHub 3。其中 73 条 Telegram 均标注同一频道 `zaihuapd` | 两个渠道占 72.8%。Telegram 或 HN 是发现入口，并不等同于原始作者 |
| 原文和引用 | 标题目标中有 23 条指向 github.com。197 条有参考链接折叠区，125 条有社区讨论链接 | 只看发现渠道会低估 GitHub 原文占比。引用区存在也无法证明每句话都得到支持 |
| 历史关联 | 244 条有标题为“背景”的段落，其中 83 条的该段包含“日报”两字 | 读者经常能看见前情。该计数按文本匹配，不能反推历史工具调用次数 |
| 分数分布 | 7 分 155 条，8 分 88 条，两者合计占 89.3%。34 条技术博客里有 22 条低于 7 分 | 若事后统一设 7 分门槛，这 22 条会消失。单一分数很难同时表达新闻紧迫性和长文的长期价值 |

**读一条具体样本。** [12 月 20 日的第二条科技新闻](https://github.com/Thysrael/Horizon/blob/670c224114a941c933910d1c4b8b2e7a9c4c7fc3/_posts/2026-12-20-summary-zh.md)把一项企业设备政策变动和 [11 月 26 日的早期报道](https://github.com/Thysrael/Horizon/blob/670c224114a941c933910d1c4b8b2e7a9c4c7fc3/_posts/2026-11-26-summary-zh.md)联系起来，同时给出当期原文和社区观点。对跟踪事件的人，“上次发生了什么、今天多了什么”比再解释一次术语有用。但若要据此更改自己的设备政策，还要核实适用对象和正式原文。

**同一篇原文可以有两个读法。** 272 个正文标题里有 266 个不同目标 URL。6 个地址各出现两次，其中 5 组跨日，1 组同日。[12 月 1 日第一处](https://github.com/Thysrael/Horizon/blob/670c224114a941c933910d1c4b8b2e7a9c4c7fc3/_posts/2026-12-01-summary-zh.md?plain=1#L106-L125)从 Hacker News 讨论读一篇文章的主张，[第二处](https://github.com/Thysrael/Horizon/blob/670c224114a941c933910d1c4b8b2e7a9c4c7fc3/_posts/2026-12-01-summary-zh.md?plain=1#L225-L240)从 Telegram 摘出其中的具体承诺。两条都是科技新闻，均为 7 分。若只保留一条标题，可能丢掉第二个角度。更好的读法是同一份原文只占一个入口，在其下并列主张、具体承诺和讨论。这里没有对两条解读的事实准确性作判断。

### 如果用户只愿意看三条

把已刊出的 272 条按天还原成带栏目和分数的条目，调用主分支的 [`apply_balanced_digest`](https://github.com/Thysrael/Horizon/blob/adff6117df6539c257cfd2233d6a3477e657a52d/src/processing/filtering.py#L26-L86)。每天最多三条，按栏目分组，只有科技新闻设置上限。前三列是各栏目入选总数。

| 同一批输入的不同选法 | 科技新闻 | 科技博客 | 财经新闻 | 实际条数 | 出现博客的期数 |
|---|---:|---:|---:|---:|---:|
| 按分数，同分保留刊出顺序 | 69 | 2 | 4 | 75 | 2 |
| 按分数，仅反转同分顺序 | 54 | 4 | 17 | 75 | 4 |
| 科技新闻每天至多 2 条 | 48 | 13 | 10 | 71 | 13 |
| 科技新闻每天至多 1 条 | 25 | 20 | 14 | 59 | 17 |

原发布者进入排序之前的候选、到达顺序与参数未知。这里固定已经刊出的内容，单独改变顺序或配额。

- **平分时，输入顺序就是隐含偏好。** 仅反转同分次序，财经新闻就在 4 条和 17 条之间变化。抽样时如果只验证总条数，会看不到这个差异。
- **上限不能保证覆盖。** 每天最多两条科技新闻能为其他主题腾出空间，同时允许空位。它不承诺每天一定有一篇博客。对涉及版本撤回的任务，关键反证能否被看见，需要独立检查。
- **增加多样性并不自动提高效用。** 若读者只看科技突发事件，限额可能挡掉第三条真正重要的消息。可以用读者当天必须知道的事项反查遗漏，再选择合适的限额。

## 四、拆开一轮运行，哪些设计真正起作用

以[主流程](https://github.com/Thysrael/Horizon/blob/adff6117df6539c257cfd2233d6a3477e657a52d/src/orchestrator.py#L87-L131)和[发布版规则文档](https://github.com/Thysrael/Horizon/blob/v2.0.0/docs/profiles.md)为准。可把它理解为六个连续的编辑决定。

| 决定 | 实现 | 容易误解的地方 |
|---|---|---|
| 去哪里找 | [采集器](https://github.com/Thysrael/Horizon/blob/adff6117df6539c257cfd2233d6a3477e657a52d/src/scrapers/collector.py)并发处理 GitHub、Hacker News、RSS、Reddit、Telegram、X、OpenBB、GDELT、Google News，主分支另有 Bluesky。区分空结果、成功、部分失败和失败 | 采集成功不代表覆盖完整。全部尝试失败会中断，部分失败仍可能出报 |
| 判断是不是同一份材料 | [第一轮合并](https://github.com/Thysrael/Horizon/blob/adff6117df6539c257cfd2233d6a3477e657a52d/src/processing/deduplication.py#L31-L110)使用规范 URL 和请求的规则范围。以正文及评论较丰富的记录为主，合并信息 | 同一地址走不同规则范围可先保留两份。URL 规范化还会丢弃锚点 |
| 按什么标准读 | [分类器](https://github.com/Thysrael/Horizon/blob/adff6117df6539c257cfd2233d6a3477e657a52d/src/ai/classifier.py#L33-L115)支持指定一套、指定候选范围、全自动。显式指定时省掉模型分类。匹配失败按默认规则或候选首项回退 | 自动匹配仍会发生回退。候选顺序和默认值会影响最终读法 |
| 是否值得入选 | [分析器](https://github.com/Thysrael/Horizon/blob/adff6117df6539c257cfd2233d6a3477e657a52d/src/ai/analyzer.py)逐条生成分数、理由、短摘要和标签。按各自阈值过滤，再在同一规则组内用模型合并同题内容，必要时补 X 回复并复评，最后分配栏目名额 | [筛选顺序](https://github.com/Thysrael/Horizon/blob/adff6117df6539c257cfd2233d6a3477e657a52d/src/processing/selection.py#L59-L178)决定费用和去重边界。跨规则组不统一做事件判定 |
| 还需查什么 | [增强器](https://github.com/Thysrael/Horizon/blob/adff6117df6539c257cfd2233d6a3477e657a52d/src/ai/enricher.py#L198-L330)按允许的段落安排历史或网络检索。同一条的多个语言共享工具结果，再逐种语言写作 | 搜索补充了材料，也引入了二手证据。模型能引用一个链接，不保证那句话就由链接支持 |
| 最后交给谁 | [排版器](https://github.com/Thysrael/Horizon/blob/adff6117df6539c257cfd2233d6a3477e657a52d/src/ai/summarizer.py)把已有结构化结果拼成 Markdown，[发布器](https://github.com/Thysrael/Horizon/blob/adff6117df6539c257cfd2233d6a3477e657a52d/src/services/publisher.py#L56-L122)处理存档、站点副本和已启用的渠道 | 生成、本地保存、站点部署、平台接受、用户阅读是不同结果 |

### 一个规则包究竟贡献了什么

一套 Profile 由四个文件组成。`match.md` 说明哪些内容归它处理，`analysis.md` 定义价值判断，`enrichment.md` 决定入选后怎样说清楚，`profile.json` 声明文本预算、段落和可用工具。读者自己的来源、门槛和配额留在运行配置里。[结构与校验](https://github.com/Thysrael/Horizon/blob/adff6117df6539c257cfd2233d6a3477e657a52d/docs/profiles.md?plain=1#L128-L238) · [运行配置示例](https://github.com/Thysrael/Horizon/blob/adff6117df6539c257cfd2233d6a3477e657a52d/data/config.github.json)

| 规则 | 主要问题 | 具体取舍 |
|---|---|---|
| [科技新闻](https://github.com/Thysrael/Horizon/blob/adff6117df6539c257cfd2233d6a3477e657a52d/profiles/tech-news/profile.json) | 今天发生了什么，为什么值得关注 | 摘要直接写，背景可查旧日报和网页，影响及社区讨论可省略 |
| [科技博客](https://github.com/Thysrael/Horizon/blob/adff6117df6539c257cfd2233d6a3477e657a52d/profiles/tech-blog/profile.json) | 这篇工程文章有什么可带走的办法 | 评分最多取 16,000 字符，解读最多 24,000 字符，取开头、中段和结尾。三个段落都不启用外部工具 |
| [财经新闻](https://github.com/Thysrael/Horizon/blob/adff6117df6539c257cfd2233d6a3477e657a52d/profiles/finance-news/analysis.md) | 信息能否显著改变对市场或公司的认识 | 区分重大政策、财报意外、一般变动和低信息量评论 |
| [AI 创作者](https://github.com/Thysrael/Horizon/blob/adff6117df6539c257cfd2233d6a3477e657a52d/profiles/ai-creator/analysis.md) | 未来一至三天是否值得做成面向中文读者的选题 | 关注可核实变化、对实际使用的影响以及表达空间 |
| [模拟飞行](https://github.com/Thysrael/Horizon/blob/adff6117df6539c257cfd2233d6a3477e657a52d/profiles/flightsim-news/analysis.md) | 玩家可以做什么，在哪个平台可用 | 预告与可下载版本、适用范围和实际体验决定价值 |

长文规则只有在输入真的包含长文时才发挥作用。RSS 全文提取是[按源开启的选项](https://github.com/Thysrael/Horizon/blob/adff6117df6539c257cfd2233d6a3477e657a52d/docs/extractors.md?plain=1#L7-L39)，提取失败会回到订阅源提供的文本。对只提供标题和导语的源，扩大字符预算无法补足证据。界面应让读者看出这次究竟读到了全文、摘要还是标题。

## 五、三个可复现的工程实验

### 实验 A　只收三条日报，模型调用会少七成吗

我在主分支输入 100 个不同 URL 的合成 RSS 条目，使用真实分类、评分、选材、增强和 Markdown 渲染代码，只把模型客户端换成记录调用次数的固定响应。条目均归入科技新闻、评分 8、无重复，工具规划返回空请求。每轮均检查中英文或中文成稿中的条数。[编排](https://github.com/Thysrael/Horizon/blob/adff6117df6539c257cfd2233d6a3477e657a52d/src/orchestrator.py) · [工具规划与分语言生成](https://github.com/Thysrael/Horizon/blob/adff6117df6539c257cfd2233d6a3477e657a52d/src/ai/enricher.py#L198-L330) · [上游双语测试](https://github.com/Thysrael/Horizon/blob/adff6117df6539c257cfd2233d6a3477e657a52d/tests/test_enricher.py#L157-L198)

| 规则与篇幅 | 分类 | 评分 | 同题判断 | 工具规划 | 生成正文 | 合计 |
|---|---:|---:|---:|---:|---:|---:|
| 自动分配，10 条双语 | 100 | 100 | 1 | 10 | 20 | 231 |
| 自动分配，3 条双语 | 100 | 100 | 1 | 3 | 6 | 210 |
| 固定科技新闻，10 条双语 | 0 | 100 | 1 | 10 | 20 | 131 |
| 固定科技新闻，3 条中文 | 0 | 100 | 1 | 3 | 3 | 107 |

**把成稿从 10 条减到 3 条，调用次数只少 9.1%。** 对内容单一的来源预先指定读法，第一组直接少 100 次。它也有相应代价，混合来源被固定后，长文可能永远得不到适合的评判标准。

在所有请求一次成功、没有已有分类可复用的一轮里，逻辑调用量可按下式估算。

`合并后条数 + 需模型分类的条数 + 启用同题判断且至少两条的规则组数 + 新增回复复评数 + 带工具权限的入选条数 + 入选条数 × 语言数`

即使最终没有执行搜索，规划本身仍可能调用模型。篇数限制主要影响末两项。实际费用还要考虑文本长度、缓存、模型单价、格式修复、重试和外部检索。脚本计的是客户端调用，未向任何模型发请求。上游有[按供应商累计的用量记录](https://github.com/Thysrael/Horizon/blob/adff6117df6539c257cfd2233d6a3477e657a52d/src/ai/tokens.py)，可用它实测再设置预算。对长文尤其应同时看输入字符和词元数。

### 实验 B　默认规则是否会放过空分

在 v2.0.0 和主分支复用[上游测试条目工厂](https://github.com/Thysrael/Horizon/blob/adff6117df6539c257cfd2233d6a3477e657a52d/tests/test_balanced_digest.py#L31-L81)和实际 `filter_items`。输入科技新闻 9、8、8、6 分，财经 7 分，博客 5 分，AI 创作者 2 分，模拟飞行有分析记录、分数为空。关闭模型主题去重，不请求新回复，两版得到相同结果。

| 配置 | 入选结果 |
|---|---|
| 仿向导设置，科技新闻 7、博客 4、财经 7，其余未设 | 7 条。仅科技新闻 6 分被排除，2 分和空分留在末尾 |
| 给另两套也明确设置 7 分 | 5 条。2 分和空分被排除 |
| 仿向导设置，最多 3 条 | 9、8、8 分，全是科技新闻 |
| 再按规则分组，科技新闻至多 1 条 | 科技新闻 9 分、财经 7 分、博客 5 分 |

关键在于[向导配置](https://github.com/Thysrael/Horizon/blob/adff6117df6539c257cfd2233d6a3477e657a52d/src/setup/wizard.py#L335-L348)只设置三套阈值。[资格判断](https://github.com/Thysrael/Horizon/blob/adff6117df6539c257cfd2233d6a3477e657a52d/src/processing/selection.py#L107-L126)要求有分析记录，但没有阈值时不检查分数。明确设置 0 也与不设置不同，前者允许有效 0 分并拦住空分。若本轮所有条目都没得到有效分数，[完整流程会终止](https://github.com/Thysrael/Horizon/blob/adff6117df6539c257cfd2233d6a3477e657a52d/src/orchestrator.py#L252-L271)。这个实验演示的是**部分失败时的筛选边界**，不能据此说日报一定刊出空分项。调研时[修复提案 #376](https://github.com/Thysrael/Horizon/pull/376)仍开放。

### 实验 C　同一地址在什么情况下变成两条

向两版的 [`merge_cross_source_duplicates`](https://github.com/Thysrael/Horizon/blob/adff6117df6539c257cfd2233d6a3477e657a52d/src/processing/deduplication.py#L31-L110)各输入一条 Hacker News 和一条 Telegram 记录。两条的基础地址相同，第一条带 `#v1`，分组前丢弃片段。两版结果一致。

| 第二条的变化 | 第一轮合并后 | 含义 |
|---|---:|---|
| 同为科技新闻，基础地址无锚点，或加 `utm_source` | 1 条 | 常见跟踪参数不会制造重复 |
| 同为科技新闻，锚点改为 `#v2` | 1 条 | 同页不同版本可能在第一轮就被合并 |
| 同为科技新闻，加业务参数 `?release=2` | 2 条 | 业务参数保留 |
| 地址不变，第二条允许在科技新闻和财经之间选择 | 2 条 | 请求的规则范围也属于分组条件 |

[示例配置](https://github.com/Thysrael/Horizon/blob/adff6117df6539c257cfd2233d6a3477e657a52d/data/config.github.json#L71-L75)给 Hacker News 固定科技新闻，[Telegram 配置](https://github.com/Thysrael/Horizon/blob/adff6117df6539c257cfd2233d6a3477e657a52d/data/config.github.json#L149-L158)恰好允许科技和财经两种判断。这可以解释为什么同一链接有机会进入第二轮两次。12 月 1 日实际使用的配置和模型返回值不可见，不能将它认定为那期重复的根因。

第二轮对同规则组的标题、摘要及标签作事件判断。即使模型把另一条排在组首，[实现](https://github.com/Thysrael/Horizon/blob/adff6117df6539c257cfd2233d6a3477e657a52d/src/processing/deduplication.py#L124-L180)仍选分数最高的记录为主，合并正文和评论，没有同时建立被合并原文的完整链接清单。[回归测试](https://github.com/Thysrael/Horizon/blob/adff6117df6539c257cfd2233d6a3477e657a52d/tests/test_topic_dedup.py#L73-L77)验证了主条目的选择。对普通新闻，这是节省阅读量的办法。对版本复核，最新的撤回说明可能分数更低，合并后仍需能引用它的独立日期和原句。

## 六、可信度、历史与自动运行

### 前情、证据和结论要分别看

**前情检索很轻。** [历史检索实现](https://github.com/Thysrael/Horizon/blob/adff6117df6539c257cfd2233d6a3477e657a52d/src/processing/history.py#L82-L198)直接读取本地 Markdown 的标题、首段和标签，按 BM25 匹配，默认回看 90 天。检索上界受当前日期与条目日期限制，排除同一 URL 并返回至多三项。它适合把过去的报道带回阅读现场。它不负责在新一期中排除所有已刊内容。

**引用约束对格式有效。** [工具计划](https://github.com/Thysrael/Horizon/blob/adff6117df6539c257cfd2233d6a3477e657a52d/src/ai/prompting/enrichment.py#L9-L18)最多考虑三个请求，历史搜索一次。代码核对目标段落、可用工具和参数，并拒绝不存在或属于其他段落的引用编号。[段落校验](https://github.com/Thysrael/Horizon/blob/adff6117df6539c257cfd2233d6a3477e657a52d/src/ai/enricher.py#L315-L382)能发现串用编号，却无法判断原文是否支持“所有用户已可用”。对补充搜索只能取得标题和短摘要的情况尤其要谨慎。[搜索实现](https://github.com/Thysrael/Horizon/blob/adff6117df6539c257cfd2233d6a3477e657a52d/src/processing/tools.py#L29-L91)

**对关键事实应保留原始层次。** 以某工具先宣布即将上线、再对部分账户开放、最后暂停为例。旧日报能说明当时为什么关注，官方原文才能支撑该时点的对外事实，用户的账户是否满足条件还需单独核对。三个层次混在同一段流畅文字里，读者就很难发现哪里仍是未知。

### CLI、MCP 和 Skill 的完成条件

| 使用方式 | 真实完成条件 | 要注意的限制 |
|---|---|---|
| [命令行](https://github.com/Thysrael/Horizon/blob/adff6117df6539c257cfd2233d6a3477e657a52d/src/main.py) | 按配置生成本地 Markdown，尝试写站点副本并调用启用的邮件、Webhook 或微信 | 默认回看最近 24 小时，按运行时 UTC 日期与语言命名。同日重跑可覆盖文件并再次外发。回看 72 小时通常得到当期一份合并结果 |
| [MCP](https://github.com/Thysrael/Horizon/blob/adff6117df6539c257cfd2233d6a3477e657a52d/src/mcp/server.py#L150-L454) | 13 个工具、7 个资源。可分步抓取、打分、筛选、增强、生成并取回运行数据 | `hz_run_pipeline` 默认保留运行产物，显式保存才追加本地归档。Webhook 是独立工具，调用返回仍要检查发送状态 |
| [Agent Skill](https://github.com/Thysrael/Horizon/blob/adff6117df6539c257cfd2233d6a3477e657a52d/skills/horizon/SKILL.md) | 帮用户配置、校验、执行和安排任务。辅助脚本直接复用服务的 11 项操作 | [辅助脚本](https://github.com/Thysrael/Horizon/blob/adff6117df6539c257cfd2233d6a3477e657a52d/skills/horizon/scripts/horizon_ops.py#L18-L68)没有开放发送操作。助手参与配置后，日常评分和写作仍用 Horizon 指定的模型 |

MCP 的 [运行目录](https://github.com/Thysrael/Horizon/blob/adff6117df6539c257cfd2233d6a3477e657a52d/src/mcp/run_store.py#L20-L112)按 `raw → scored → filtered → enriched → summary` 保存阶段结果。这里的 [`raw`](https://github.com/Thysrael/Horizon/blob/adff6117df6539c257cfd2233d6a3477e657a52d/src/mcp/service.py#L361-L384) 已经合并过同地址记录，不能用它还原合并前每一条原始输入。改阈值可以从评分后重筛，关闭主题去重才可避免这一步再次调用模型。改评分标准从原材料重跑，加语言需重新增强，只改变栏目顺序可以重新排版。改写上游阶段会使下游结果失效。要比较两套规则，须分别保留运行及配置快照，防止第二次试算抹掉第一次结果。[阶段操作说明](https://github.com/Thysrael/Horizon/blob/adff6117df6539c257cfd2233d6a3477e657a52d/skills/horizon/references/pipeline.md)

### 上生产前，运维者还要补什么

| 风险 | 当前行为 | 建议验收 |
|---|---|---|
| 部分来源失效却看起来一切正常 | [采集报告](https://github.com/Thysrael/Horizon/blob/adff6117df6539c257cfd2233d6a3477e657a52d/src/scrapers/collector.py#L30-L108)能区分失败和空结果。一个源失败时其余仍可出报 | 对关键源单列最后成功时间和本期缺口，模拟一个权威源停更，验证读者能看到缺口 |
| 模型不可用或费用失控 | [模型链](https://github.com/Thysrael/Horizon/blob/adff6117df6539c257cfd2233d6a3477e657a52d/src/ai/client.py#L631-L712)可在部分连接、配额和服务错误时切换。全员评分失败或全部增强失败时主流程中断 | 先用单语、少量来源灰度，观察每个阶段的条数、词元、失败率和耗时。明确备用模型允许接收哪些材料 |
| 第二语言失败影响第一语言 | [每条增强结果](https://github.com/Thysrael/Horizon/blob/adff6117df6539c257cfd2233d6a3477e657a52d/src/ai/enricher.py#L198-L229)在所有目标语言生成成功后一起写回。单条失败可能让已成功的第一种语言也缺项 | 用第二语言失败的样本核对各语言产物和漏项数。关键读者可先用单语 |
| 外发结果不明确 | [发布器](https://github.com/Thysrael/Horizon/blob/adff6117df6539c257cfd2233d6a3477e657a52d/src/services/publisher.py#L56-L122)和[运行摘要](https://github.com/Thysrael/Horizon/blob/adff6117df6539c257cfd2233d6a3477e657a52d/src/cli/summary.py#L50-L81)有当次计数。部分失败表现为警告。主路径未见按期次和目标持久化的防重复发送记录 | 演练平台已接受但客户端超时、同日重跑、部分收件人失败。只补失败目标，结果不明先人工核对 |
| 自动运行与升级 | [日报工作流](https://github.com/Thysrael/Horizon/blob/adff6117df6539c257cfd2233d6a3477e657a52d/.github/workflows/daily-summary.yml.disabled)默认关闭，[文档部署](https://github.com/Thysrael/Horizon/blob/adff6117df6539c257cfd2233d6a3477e657a52d/.github/workflows/deploy-docs.yml)与日报生成分开。[Docker Compose](https://github.com/Thysrael/Horizon/blob/adff6117df6539c257cfd2233d6a3477e657a52d/docker-compose.yml)默认执行一次 | 配置外部定时或启用计划任务。升级前备份，按[迁移指南](https://github.com/Thysrael/Horizon/blob/v2.0.0/docs/upgrading.md)移除旧顶层 `filtering` 和 `version`，先关闭外发试跑 |

**采用判断**　对能够维护配置、容忍偶发少报的个人日报，Horizon 已有清晰的自托管路径。对团队发布、关键预警或要求事后证明每个决定的工作，需先验证覆盖率、证据留存、外发恢复和运维责任。测试通过说明代码路径在相应输入下成立，无法证明真实来源持续可用。

### 如果由我安排 Horizon 的后续开发

以下是研究建议，顺序按对读者判断的影响排列。

1. **先让读者知道漏了什么。** 把关键源失败、仅获取标题、分类回退、空分和某语言生成失败分开统计。用一次含坏源和缺正文的运行验证，读者能从当期内容直接定位受影响的条目。
2. **让规则包附带可运行样本。** 每套规则随附正例、反例和边界例，写明哪些必须出现、哪些应合并、哪里必须承认证据不足。规则变更时用同批材料对比，公布漏掉的条目与新增开销。这样才能区分“文字风格更好”和“选择真的更好”。
3. **把预算提前到采集和分析之前。** 在向导里预估自动分类、逐条评分和各语言增强的规模，允许按源限制候选量。超出预算时标明未处理范围。用实验 A 的四组输入回归，分别观察费用和遗漏。
4. **等规则可比较后，再扩展来源推荐。** 同时展示来源覆盖、完整正文比例、重复率和抽样日期，优先在相同任务内比较。仅按平均分推荐，很容易把热门转载渠道推到原始发布者之前。

## 七、Meerkat 应该借鉴什么

Horizon 最接近 Meerkat 的环节是从多源材料形成可读简报。两者在用户打开简报之后分开。前者继续补充上下文和讨论，后者还要让使用者对照自己的版本和上次决定，找出足以让自己改主意的新证据。[Meerkat 定位](../../PRODUCT.md) · [产品蓝图](../PRODUCT-BLUEPRINT.md)

| 用户的问题 | Horizon 的做法 | Meerkat 已有基础 | 本次取舍建议 |
|---|---|---|---|
| 我能把阅读经验交给别人吗 | 四文件规则包，读者自行配阈值和来源 | [源配置包](../SOURCE-PACK.md)、[主题写作规则与选材策略](../PROMPT-SYSTEM.md)已能复用和试跑 | 先为一个任务写清正反例与证据要求。验证别人能否复用，再考虑导入格式 |
| 为什么没看到这条 | 可回到分阶段结果，第三方控制台展示具体决定 | [选材策略](../../src/app/selection-policy.ts)、[引用记录](../../src/app/brief-trace.ts)和[检查历史](../NEXT-GOAL.md) | 补上未入选候选的确定原因，区分没查到、已引用、被限额和成稿未引用 |
| 两篇材料谈的是同一件事吗 | 先合 URL，再按评分类别合并主题 | [更新日志锚点](../../src/core/pipeline/text.ts)保留同页不同版本，[公开依据](../../src/app/public-evidence.ts)能选原文 | 允许合并阅读，保留不同日期、版本、锚点、撤回原句和冲突证据 |
| 上次看到什么，这次有什么变化 | 默认回查 90 天历史摘要 | [每日流程](../../src/main/daily.ts)按主题过滤 90 天内已引用条目，[决策复核](../GOAL-DECISION-REVIEW.md)可比对前后证据 | 将摘要作为找回旧材料的入口。上次决定的依据仍要回到原文 |
| 模型失效或外发状态未知时怎么办 | 支持模型切换与当次渠道报告 | [本地无模型路径](../../PRODUCT.md)、[分渠道补发](../../src/main/delivery.ts)与[回执测试](../../tests/delivery.test.ts) | 保留本地原文复核和按目标恢复。预览、回放与正式外发分开 |

### 一个可以直接用来评审的例子

下面是合成材料，不对应真实版本。技术负责人上次因为使用某个平台而决定暂缓升级。

| 时间 | 可见材料 | 编辑视角 | 复核时要保留的事实 |
|---|---|---|---|
| 周一 | 官方博客预告将支持该平台，社区转发很多 | 有关注价值，可以解释背景 | 尚无可用版本，转发没有增加独立证据 |
| 周二 | 更新日志 `#v2` 写明只面向另一平台 | 可并入周一的同一事件 | 已有发布，但未能证明本人可用 |
| 周三 | 同一日志 `#v3` 增加该平台，稍后官方补充暂停开放 | 一条高热度发布和一条低热度修订 | 两个锚点、变更时间与撤回原句都要可查。处置由用户决定 |

在这个例子里，第一屏只需要讲清“周三曾开放，随后暂停”，并提供两处依据。旧预告和社区讨论放在展开后的前情。若补充说明的原文未取得，就必须标清核查缺口。标题热度、来源数量和历史模型摘要都不能把未知改成已满足。

### 建议的验证顺序

**先保持既定试用可比。** [B3 独立抽测](../verification/next/b3/README.md)中，隔离候选仅命中 5/16 个正例和 1/4 个明确撤回，旧版分别为 4/16、2/4。两版均未把反例误判为满足。这是两项 Claude Code 条件上的小样本，不能扩展成全部能力的准确率。它说明“少漏一些正例”可能以“多漏一次撤回”为代价。当前应继续按[主持人手册](../TRIAL.md)分别测原有工具、合并阅读、合并加个人条件，不向其中一组单独增加新助手。

**另做一次只读选材回放。** 此提案沿用现有试用门槛，与真人试用分开运行。优先使用本地已有事件与来源记录。若某一步旧数据不足，明确显示无法还原，不编造事后理由。

| 要验证的结果 | 最小验收方式 | 停止条件 |
|---|---|---|
| 能回答“为什么没出现” | 固定一批材料和时间，记录每条的来源、原始 ID、入选阶段和排除理由。分别放入未采集成功、已引用、重复、限额、未被正文引用的例子，逐条核对 | 把源失败显示为无变化，或把没被引用解释成“不重要” |
| 能解释两个规则的差异 | 同一批输入只调一个上限，输出新增、移除和未变化三组，重复执行结果一致。反转同分顺序，明确哪些变化来自排序 | 需要重新采集、调用模型或改变正式选材才能解释差异 |
| 关键反证没有消失 | 覆盖同页不同版本、同文跨源、只有标题、发布后撤回、跨日更正。即便不进前三，反证仍可从对应版本找到，重复转发不增加独立证据数 | 任何撤回原文、版本或有效锚点丢失，或把证据不足自动判为满足 |
| 回放没有副作用 | 前后核对正式简报、选材引用、已读、手工决定、排程和发送记录。额外模型、采集和投递请求均为零 | 写入业务状态或触发外发 |

**最后再决定是否扩展。** 如果目标用户反复核对漏项，优先把回放做成面向用户的解释。如果主要耗时在找原句，先改善证据定位。如果已有工具与合并阅读效果接近，停止追加规则。只有出现同类判断在第二个领域反复发生的证据，再试模型 API 弃用或 SDK 兼容性规则。外部规则包、共享市场、全自动提醒均可后置。

## 八、复核方法与证据边界

### 版本与自动化测试

两个版本使用独立临时目录和各自的 `uv.lock`，macOS、Python 3.12.10、开发测试依赖。直接从源码执行 `python -m pytest`，没有修改上游断言。`sgmllib3k` 采用锁文件所列源码包，校验散列后直接加载其 Python 模块。测试进程隔离用户主目录和外部网络，仅允许本机回环通信。首次完全禁网时主分支 26 项登录回调测试无法绑定本机端口，允许回环后完整重跑。

| 对象 | 实测 | 不能从这里推出什么 |
|---|---|---|
| [v2.0.0 测试](https://github.com/Thysrael/Horizon/tree/v2.0.0/tests) | 1,180 通过，0 失败，0 跳过，2 条警告 | 未执行真实账号登录、真实推送或长期定时运行 |
| [主分支测试](https://github.com/Thysrael/Horizon/tree/adff6117df6539c257cfd2233d6a3477e657a52d/tests) | 1,497 通过，0 失败，0 跳过，2 条警告 | 未对真实模型的事实准确率、不同语言质量和可用率做评测 |

两次警告均来自 Pydantic Settings 的字段声明和 urllib3 的可选 SOCKS 支持。上游 [CI](https://github.com/Thysrael/Horizon/blob/adff6117df6539c257cfd2233d6a3477e657a52d/.github/workflows/ci.yml)还包含 Linux 与不同 Python 版本，本次未全矩阵复跑。提交统计使用 `git rev-list --count v2.0.0..adff611` 和固定提交的 `git log --no-merges`，与会变动的网页计数分开处理。

### 复算公开日报的关键数字

从上面的发布站点固定提交取出 `_posts` 目录，放入主分支临时副本的 `published/_posts`。下例在该副本根目录用开发测试环境运行，读取公开 Markdown 和上游测试工厂，无需模型。候选数来自页首，正文按三级链接标题切分，URL 按原字符串计数。用栏目名映射规则 ID，保留已经刊出的分数。未拿到作者后台被排除的条目、历史运行配置和费用记录。

<details>
<summary>展开 Python 复算示例</summary>

```python
import re
import sys
from collections import Counter
from pathlib import Path
from statistics import median

sys.path.insert(0, "tests")
from test_balanced_digest import CategoryGroupConfig, DigestConfig, make_item
from src.processing.filtering import apply_balanced_digest

profiles = {"科技新闻": "tech-news", "科技博客": "tech-blog", "财经新闻": "finance-news"}
days, urls, total = [], [], 0
for file in sorted(Path("published/_posts").glob("2026-12-*-summary-zh.md")):
    if file.name[:10] > "2026-12-27":
        continue
    body = file.read_text(encoding="utf-8")
    fetched, published = map(int, re.search(r"从 (\d+) 条内容中筛选出 (\d+) 条", body).groups())
    total += fetched
    items = []
    for line in body.splitlines():
        if line.startswith("## "):
            profile = profiles[line[3:]]
        match = re.match(r"^### \[.*\]\((https?://.*)\) ⭐.*?(\d+\.\d+)/10", line)
        if match:
            urls.append(match[1])
            items.append(make_item(str(len(urls)), float(match[2]), None, profile))
    assert len(items) == published
    days.append(items)

print(len(days), total, len(urls), len(set(urls)), median(map(len, days)))
for cap, reverse in [(None, False), (None, True), (2, False), (1, False)]:
    groups = {}
    if cap:
        groups["news"] = CategoryGroupConfig(limit=cap, categories=["tech-news"])
    config = DigestConfig(max_items=3, group_by="profile", category_groups=groups)
    counts = Counter()
    for items in days:
        result = apply_balanced_digest(items[::-1] if reverse else items, config)
        counts.update(item.processing.classification.profile for item in result.items)
    print(cap, reverse, counts)
```

</details>


<details>
<summary>展开实验 A 的模型调用计数示例</summary>

在同一主分支快照的开发测试环境中独立运行。该脚本不读取公开日报，也不调用模型服务。固定响应按该快照的提示词格式区分阶段，换版本后应重新核对阶段名称与返回结构。

```python
import asyncio
import io
import json
import sys
from collections import Counter
from pathlib import Path

from rich.console import Console

sys.path.insert(0, "tests")
from test_balanced_digest import DigestConfig, make_item, make_orchestrator
from src.ai.classifier import classification_system_prompt
from src.ai.prompting.deduplication import TOPIC_DEDUP_SYSTEM
from src.ai.summarizer import DailySummarizer


class RecordingModel:
    def __init__(self):
        self.calls = Counter()

    async def complete(self, system, user, **kwargs):
        if system == classification_system_prompt():
            stage = "classify"
            result = dict(profile="tech-news", confidence=1, reason="test")
        elif system == TOPIC_DEDUP_SYSTEM:
            stage = "deduplicate"
            result = dict(duplicates=[])
        elif "tool_requests" in system:
            stage = "plan"
            result = dict(tool_requests=[])
        elif "# Block contract" in system:
            stage = "generate"
            blocks = [dict(id=k, title=k, content="test") for k in ("summary", "background")]
            result = dict(title="sample", blocks=blocks)
        else:
            stage = "score"
            result = dict(score=8, reason="test", summary="test", tags=["example"])
        self.calls[stage] += 1
        return json.dumps(result)


async def replay(route, limit, languages):
    model = RecordingModel()
    app = make_orchestrator(DigestConfig(max_items=limit))
    app.ai_client = model
    app.config.ai.languages = languages
    app.config.ai.throttle_sec = 0
    app.storage.summaries_dir = Path("summaries")
    app.console = Console(file=io.StringIO())
    rows = [make_item(str(i), 8, None, route) for i in range(100)]
    for row in rows:
        row.processing = None
    scored = await app.analyze_items(app.merge_cross_source_duplicates(rows))
    selected = await app.select_digest_items(scored, log=False)
    result = await app.enrich_items(selected.items)
    assert result.succeeded_count == limit
    for lang in languages:
        text = await DailySummarizer().generate_summary(selected.items, "2026-12-27", len(rows), lang)
        assert text.count("### [") == limit
    print(route, limit, languages, model.calls, sum(model.calls.values()))


asyncio.run(replay("auto", 10, ["zh", "en"]))
asyncio.run(replay("auto", 3, ["zh", "en"]))
asyncio.run(replay("tech-news", 10, ["zh", "en"]))
asyncio.run(replay("tech-news", 3, ["zh"]))
```

</details>
