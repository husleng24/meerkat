# Using Meerkat

[Home](../README.md) · [简体中文](USAGE.md) · [Data and privacy](DATA.en.md) · [Development and troubleshooting](DEVELOPMENT.en.md)

This guide covers the stable release, [v0.2.2](releases/v0.2.2.md). The interface and linked topic guides are in Chinese. If your sidebar has five destinations (今日, 跟踪, 周回顾, 资料库 and 设置), start with [the development build](#in-the-development-build).

## Generate your first brief

1. Pick one interest and review the proposed sources and credential notice. Meerkat can use credentials already on your device, even on the first run. Check [what leaves your device](DATA.en.md) before generating a brief.
2. Click **Generate first brief** (生成第一份简报). Watch progress by source or cancel the run. You can also skip setup, choose a topic in Today (今日简报) and click Update (更新) later. Existing libraries skip setup.
3. Check the date and source coverage first. If a feed failed, open Sources (事实源), check the subscription and update the topic again. Editions follow Beijing time (UTC+8). The latest available brief may be several days old.

You can use Meerkat without an account. With no model key, you can still fetch headlines and links, track products, save notes and review the week. Fetching new material needs a connection. For a Chinese overview and section summaries, connect a model under 设置 → 模型与密钥.

## Check what changed

| Question | Where to look |
| --- | --- |
| Was this in the last edition? | Click Compare (与上期对比). Meerkat matches links and similar headlines. It can miss an item when both change. “Absent from the previous edition” (上期未列出) tells you only that the two lists differ. |
| Which source supports this sentence? | Open the source count at the top and inspect the sentence citations (每句引用明细). Use the links on a card to read the originals and expand 来源依据 to check source details. |
| What would change my mind? | Use 记下我的判断 on a card. Record the impact, next step and evidence you need. For example, “Retest once the vendor confirms SAML support for self-hosted deployments.” |
| Where is an older story? | Browse past editions by date in 历史简报. Search (搜索) covers headlines and summaries with source, section and date filters. Read, saved and hidden states persist locally. |

In v0.2.2, rules label items as fact, inference or rumor. An optional model check (语义核对（模型）) suggests matching sources. Citation coverage counts sentences linked to evidence. Open the source to check whether it supports the claim. See [Reading the evidence indicators](TRUST.md).

Use `Ctrl` on Windows or `⌘` on macOS with `1` through `9` to switch topics, `K` to search or `J` to toggle brief chat.

## Get alerted to progress

### Follow a story

In v0.2.2, choose 有实质进展再告诉我 on an item or event, confirm the topic and click 开始跟踪 (Start tracking). The [development build](#in-the-development-build) supports one-click tracking from brief items.

For a specific trigger, open 设置提醒 → 满足条件, name the product, scope and action, and check the preview before saving. Try “Orbit 自托管正式版支持 SAML” for SAML support in Orbit’s stable self-hosted release. You can also watch for evidence against a saved judgment (出现反证) or save updates for the weekly review (每周汇总).

Under Tracking (跟踪), use 编辑提醒 to specify key sources. When no alert arrives, check the last successful scan, recent coverage and reason for withholding an alert. A failed source can leave a gap. Immediate updates stay in Today for the selected topic until you mark each one seen (标为已看). Restarting, rewriting the brief or choosing Later (稍后再看) keeps them pending.

### Decide whether to retest a release

1. Click Track product (跟踪产品) below the first brief or in Tracking. Choose Claude Code or Codex CLI and a topic. Review the official source, scope and schedule. Once confirmed, checks run with the topic.
2. Alerts start with stable releases published after activation. After a break, the next scan highlights the latest one by **official publication time**. Expand the batch for earlier versions and original notes. Explicit corrections or withdrawals appear separately for versions previously highlighted, included in a batch or cited in a decision, even after you mark them seen.
3. In Review and record (复核与记录), enter your installed version, environment and retest criteria. Numeric comparisons cover only locally collected releases. For Claude Code, Meerkat can flag explicit availability announcements for MCP server skills and event subscriptions. Check Codex CLI, custom requirements and deployment compatibility manually.
4. With official evidence available, choose Schedule a retest (安排重测), Wait (继续等) or No action needed (无需处理), optionally adding your reason. You still run the test or upgrade yourself. Marking an update seen only clears it from your reading queue.

**If you see 尚未证实 (unconfirmed), open the original notes.** In one [offline evaluation](RECHECK-EVALUATION.md), the rules missed four of eight announcements that explicitly met the criteria. This result applies only to that sample.

To share with a colleague, preview 复制公开说明. It includes public evidence and verification notices by default. Your last choice and private note are opt-in. See [Tracking examples and limitations](WATCH.md).

### When should you retest Claude Code?

Your team wants to use skills from MCP servers in an automated workflow. The release notes say the feature is generally available. Does it work in non-interactive mode?

1. **Catch up on releases.** Open Claude Code in Tracking (跟踪). In this example, two stable releases appeared between checks. The alert shows the latest, v2.1.353. Expand it to see v2.1.352 as well.
2. **Check your requirements.** In Review and record (复核与记录), enter “non-interactive mode” under Deployment environment (部署环境). The announcement confirms general availability but says nothing about that environment.
3. **Record your decision.** Under 我的判断, enter a note like “Verify non-interactive mode before adding it to our workflow.” Then choose Wait (继续等). In [Weekly review](#revisit-decisions-at-the-end-of-the-week), compare the original wording with your requirements and your reasoning before scheduling a retest.

![Claude Code tracking shows two releases in one alert, the official quote, an unverified environment and a personal note](assets/v0.2.2-tracking.png)

*Meerkat v0.2.2 on Windows with demo data.*

## Revisit decisions at the end of the week

Weekly review (周回顾) covers today and the preceding six days in Beijing time. It brings together item and event notes, brief and no-change counts, tracking updates and product decisions. Compare the conditions you recorded with the original evidence and any corrections. Use 查看跟踪 to investigate an open question.

![Weekly review shows the original Claude Code announcement, two release links and the reason for waiting](assets/v0.2.2-weekly.png)

*Meerkat v0.2.2 on Windows with demo data. The team chose to wait because the announcement did not cover non-interactive mode.*

## Choose topics, sources and schedules

- **Topics** have separate sources, briefs and schedules. Domains group topics. In the topic list under Settings, click 选事实源 to search, tick sources or add recommendations. New topics start with up to eight recommended sources. The built-in Hacker News topic follows HN alone.
- **Sources** can belong to multiple topics. In 事实源, click 新增事实源, fill in type, address, tier and section, then select the topics. After saving, click 测试 to check the feed. Topics share its address and health status. To remove a feed from one topic, untick it there.
- **Reuse a setup** by exporting one topic (导出当前主题) or everything (导出全部) from Sources. On the other device, choose 导入配置 and review the preview before confirming. The [JSON pack](SOURCE-PACK.md) carries sources, topics and domains. For past briefs, see [Backup and recovery](DATA.en.md#upgrades-and-recovery).
- **Daily schedules** default to 08:30 in the device’s time zone. Keep the app running and check the tray for the next run. A missed run can catch up once within six hours. Choose a topic and open 设置 → 每日排程 to change the time or disable scheduling.

## Tune selection and writing

| Goal | Action |
| --- | --- |
| Change coverage or length | Under 设置 → 选材策略, adjust the lookback window, candidate cap, target range, sections and keyword weights. The default window is 48 hours, with a target of 15–24 items when enough material is available. |
| Narrow a topic’s focus | Choose 编辑重点 in the topic list. Specify what to include and skip. In the development build, expand 管理 first. |
| Change the writing style | Edit the template in 设置 → 简报风格. Preview variables (预览变量), then try it on recent material (试跑（最近素材）). Inspect the draft, citations and link rate. You can save a 1–5 star rating and notes. |

Saving edits to a built-in template creates a local copy for this topic. Restore default (恢复默认) keeps the custom style and version history. Saving a new version (保存为新版本) of a shared style affects every topic using it. To change just this topic, choose 另存为副本. See [Prompts and trials](PROMPT-SYSTEM.md).

To use the changes, open 设置 → 手动运行 (运行与导出 in the development build). Collect now (立即采集) fetches new material. Rewrite (重新成稿) reuses local material and cannot confirm current coverage. If the model times out or body citations fail validation, Meerkat keeps the existing edition for that day. With no earlier edition that day, it offers a local preview only and skips delivery.

## Ask questions, group coverage and explore videos

- **Ask about an edition** by clicking the Meerkat icon at the top left of Today, or the chat button at the bottom of the sidebar on other pages. Pick a configured provider. Each topic has one conversation per day. The model receives the brief and thread history. Unselected raw material stays out of this chat. See [Brief chat](AI-CHAT.md).
- **Investigate an item** by selecting text to ask a question. Within a news card, you can also choose Track (跟踪). In a comment, try `@agent 请整理这件事的时间线` to request a timeline. Expand the [timeline](EVENT-TIMELINE.md) for sources, gaps and open questions. With no model or invalid citations, reports appear grouped by date.
- **Browse by company or person** in Entities (实体). Meerkat recognizes official OpenAI and Anthropic sites and GitHub release links alongside aliases. For example, it can file a Claude Code release under Anthropic even when the title is just a version number. Add aliases to improve matching. Merge related events or choose 拆分事件 to split one. Restore automatic grouping with 恢复自动事件. Event and item judgments remain separate.
- **Explore a video** in 视频解读. Add a YouTube creator by `@handle` or channel URL and choose from the latest 12 videos. Captions are required. Meerkat does no audio transcription. A model can suggest what to watch, timestamps and chapters. The transcript comes from the captions. Copy the report or export Markdown.

## Send, share and update

- **Scheduled delivery**. In 设置 → 每日推送, configure a webhook or SMTP, save and send a test. Open 定时简报交付记录 and filter for 待处理. When a delivery needs attention for the current topic, Today also shows 查看交付记录. If the result is unknown (结果未知), check the destination before resending. See [Delivery and retries](DATA.en.md#scheduled-delivery).
- **Phone reading**. Open the top-right menu (…) in Today and click 手机阅读. Open the link on your phone on the same trusted network. Anyone who can reach the computer and has the link can read the snapshot. Stop sharing when done. Links expire after 30 minutes. See [Phone reading](DATA.en.md#phone-reading).
- **Export**. In 设置 → 手动运行 (运行与导出 in the development build), export the selected topic’s latest brief as Markdown, HTML or PDF, or choose 复制富文本 to paste into email.
- **Updates**. Click the download icon with a red dot near the lower left, or click 检查更新 in 设置 → 关于 (关于与反馈 in the development build). Check the version and installer, download in your browser, quit from the tray and install manually. Review [backup and recovery](DATA.en.md#upgrades-and-recovery) first.

## In the development build

These changes are not in the v0.2.2 installers. See the [development build screenshots](verification/desktop-reading/README.md).

**On first launch**, try the local example (查看本地示例). It works offline and saves nothing. Choose one of four interests, review the sources and data sharing, then click 生成第一份简报. You can also create a custom topic (自定义主题) or skip setup. You need a connection to fetch headlines and read originals, but no model key.

| Destination | What to do |
| --- | --- |
| Today (今日) | Click the topic beside the date to switch or create a topic. Review pending updates, then use 展开 N 条简报 or press j to read the full list. Click the tracking summary to see when checks ran and what they covered. 查看依据 shows the evidence. 稍后再看 keeps the update pending. |
| Tracking (跟踪) | Manage alerts for products and events. Open 复核与记录 on a tracked product to check release evidence. Expand 设置个人条件 to enter your environment and retest criteria. |
| Weekly review (周回顾) | For outstanding checks (当前待核事项), click 回到复核. Below, review the last seven days of product decisions, notes and updates. Marking an update seen keeps it in this history. |
| Library (资料库) | Switch between search (搜索), past briefs (历史简报), videos (视频解读) and entities (实体). Click 今日 to return to the latest edition. |
| Settings (设置) | Under 常用, choose feeds for one topic in 本主题订阅. Add, troubleshoot or import shared sources in 管理全部事实源. Find selection and style under 更多设置 and diagnostics under 帮助. Narrow windows use a dropdown. |

**Check for updates.** Choose … → 更新. If a source or tracking check is incomplete, click 重新检查 directly. If today's brief is already published, Meerkat saves new material locally and preserves the original edition and its coverage record. To rewrite it using the new material, choose 设置 → 运行与导出 → 重新成稿.

**Read a brief.** Click an overview line with an arrow to jump to the item. A card count means you can choose from several matches. Unmatched lines stay as plain text. Click a headline for details and original links. Expanding an item leaves its read status unchanged. Press `j` to select the first item and again to move down the list. Press `?` for shortcuts. Select an item before using shortcuts to save it, hide it, mark it as read or open the original.

**Check the evidence.** Click a source warning to inspect citations directly. The … menu also gives access to sources and citations (来源与引用), edition comparisons and phone reading. Wording can trigger speculation (含推测) or rumor (传闻) labels. Missing evidence gets a separate warning. Check the original even when no warning appears.

**Track in one click.** Expand an item. If you see 关联报道, choose the report to track, annotate or comment on. Click 有实质进展再告诉我. If the topic is clear and covers all original sources for that report, Meerkat saves the alert and checks it on the next run. Otherwise, review the topic and coverage before clicking 开始跟踪. With no overlap, switch topics or choose 仅跟踪其他来源 to follow other sources only. The topic needs at least one enabled source. Use 管理跟踪 to adjust alerts. See the [tracking guide](WATCH.md).

### Check history and evidence

- **Investigate a quiet week**. Open 检查历史 on a tracked product. Browse Monday through Sunday in the device’s time zone to find missed checks, incomplete scans or alerts. Expand a check for release evidence and the last complete scan. This date range differs from Weekly review.
- **Copy one or two pieces of evidence**. Select public excerpts in 复核与记录, preview and choose 复制选中依据. Your decision and reading state stay unchanged.
- **Find out why a report missed the cut**. In 选材策略 → 试算选材, compare two candidate caps on the same local material without changing settings or the brief. 历史引用 separately searches saved evidence from the topic’s last seven editions. A trial today cannot reconstruct a past selection.
