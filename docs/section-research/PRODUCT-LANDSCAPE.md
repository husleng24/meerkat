# 四款相邻产品能替用户做到哪一步

2026-12-26（本机时间）核对英文官网和帮助中心。价格以页面展示的美元符号 $ 记录，年付折算价与按月订阅分列。未登录结算，也未实测付费功能。以下价格说明厂商如何划分套餐，无法据此估计 Meerkat 的付费率。未标注发布日期的动态页面以本次查询为准。

## 官方证据

### Inoreader 已能从一组订阅定时生成报告

个人 Pro 常规年付折 $7.50/月，按月订阅 $9.99。页面同时显示节日年付优惠折 $3.75/月。Pro 包含 2,500 个 RSS 订阅、30 个监测流和 30 条规则。[官方价格与配额](https://www.inoreader.com/pricing)

2026-03-25 发布的自动报告支持从订阅、文件夹、标签或团队频道选择素材，限制篇数、设置时间和提示词、预览成稿。结果以文章保存，可批注、分享或导出。[功能公告](https://www.inoreader.com/blog/2026/03/automated-intelligence-reports-for-insights-delivered-to-you.html) 11 月 1 日更新的帮助页明确，单篇摘要包含在 Pro 内，多篇报告及自动报告在 Pro 和 Custom 下须增购，Team Intelligence 已包含。本次未核实增购价。[套餐边界](https://www.inoreader.com/help/intelligence/intelligence-reports/are-intelligence-reports-available-in-all-plans)

这也修正了[旧审计](../MARKET-AND-UX-AUDIT.md)对 RSS 工具的判断。Inoreader 早在 2015 年就介绍过停更和故障源列表。[仪表板说明](https://www.inoreader.com/blog/2015/02/inoreader-how-to-customizing-dashboards.html) 2026 年 11 月更新的帮助页还说明，至少有 10 名 Inoreader 读者、符合公开条件的 RSS、Atom 或 JSON 订阅可免费查看最近两天的抓取可靠性。[来源分析](https://www.inoreader.com/help/publishers/feed-analytics/what-is-feed-analytics)

### Visualping 已允许免费用户描述什么变化才重要

免费档限 1 人、5 页、每月 150 次检查，最快每小时一次。Personal 1K 限 1 人、10 页、每月 1,000 次，最快每 15 分钟一次，年付 $120 或按月付 $14。所有档位都提供 AI 变化摘要、重要性标记、自然语言提醒条件、REST API 和 MCP。[价格与功能对照](https://visualping.io/pricing) 2026 年 12 月 17 日更新的文档还说明，输入网址后会建议可跟踪的内容。[条件配置](https://help.visualping.io/en/articles/6308993)

**按配额推算**，一个页面若连续 30 天每 15 分钟检查一次，需要 2,880 次。因此选购时必须同时考虑检查频率和月总量。

### Readwise 将阅读与摘录复习分成不同套餐

个人 Reader 单独年付折 $7.99/月，支持订阅、PDF、视频、高亮、搜索和 AI 辅助阅读。Full Readwise 年付折 $9.99/月，包含 Reader、Highlights 和 Books，可每日复习摘录并导出至 Notion 或 Obsidian。[官方价格](https://readwise.io/pricing) Reader 的 Daily Digest 会从订阅和稍后读中重新挑选材料，iOS 角标只提示当天是否已看，上限为 1。[Daily Digest 说明](https://docs.readwise.io/reader/docs/faqs/daily-digest)

### Feedly Market Intelligence 面向需要对内交付的团队

Standard 整队年付折 $1,600/月，最多 10 席，含 100 个 AI Feeds 和 5 套通讯模板。Advanced 整队年付折 $2,400/月，最多 25 席，含 200 个 AI Feeds、Ask AI、API 与单点登录。这两档均为市场情报产品定价。[官方价格](https://feedly.com/market-intelligence/pricing)

Ask AI 可以生成带行内引用的报告。官方披露，从所选订阅和资料板自动选文时，系统先读前 100 篇，再挑出 10 篇分析。用户可手动指定文章，材料不足时系统还可能补充检索。[产品说明](https://feedly.com/market-intelligence) · [选文机制](https://docs.feedly.com/docs/how-ask-ai-and-research-select-articles)

## 给 Meerkat 的判断与验证建议

**优先验证“我之前的选择还成立吗”。** 定时报告、条件提醒、来源健康和带引用的问答都已有直接替代。Meerkat 可以利用现有[发布跟踪与更正记录](../WATCH.md)，让用户分辨本周哪些变化值得重新评估，哪些判断因为关键来源失效仍无法复核。应用退出期间没有持续检查，这个限制应随上次有效检查时间一起展示。

| 对照产品 | 给同一位技术负责人的验证任务 | 判断是否值得继续 |
| --- | --- | --- |
| Inoreader | 一条官方源失效，其他媒体仍在转载旧稿 | 能否找到受影响的判断并准确说出尚未确认的部分 |
| Visualping | 先发布预览版，再转正式版，随后撤回 | 能否识别同一版本的变化，少报转载且不漏更正 |
| Readwise | 周五重新打开周一的一条判断 | 能否依据新证据保留或修改判断，并说出理由 |
| Feedly | 给同事写一份升级建议 | 接收者能否从导出内容复核来源、适用范围和未知项 |

用同一组公开材料和相同时间窗做对照，逐次记录完成时间、错误结论、漏掉的更正和用户随后采取的行动。若现有工具同样准确且更快，应缩小场景或停止投入。以上是待做的比较，尚无优胜结论。
