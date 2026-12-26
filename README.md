# Meerkat

**English** · [简体中文](README.zh-CN.md)

**See what changed in any field, effortlessly.**

A local-first daily brief: it watches the fields you care about, keeps only what actually changed,
and tells you what is different from yesterday.

![Sidebar: topics grouped by domain](docs/assets/ui-two-level-sidebar.png)

> v0.2.0 · typecheck / build green · built and run on macOS · Windows artifacts built by CI

## Download

Grab an installer from [Releases](https://github.com/husleng24/meerkat/releases):

| Platform | File |
|---|---|
| macOS (Apple Silicon) | [Meerkat-0.2.0-arm64.dmg](https://github.com/husleng24/meerkat/releases/download/v0.2.0/Meerkat-0.2.0-arm64.dmg) |
| macOS (Intel) | [Meerkat-0.2.0-x64.dmg](https://github.com/husleng24/meerkat/releases/download/v0.2.0/Meerkat-0.2.0-x64.dmg) |
| Windows (installer) | [Meerkat-0.2.0-x64.exe](https://github.com/husleng24/meerkat/releases/download/v0.2.0/Meerkat-0.2.0-x64.exe) |
| Windows (portable) | [Meerkat-0.2.0-portable.exe](https://github.com/husleng24/meerkat/releases/download/v0.2.0/Meerkat-0.2.0-portable.exe) |

Both macOS builds are signed with a Developer ID and notarized by Apple, so they open with a
normal double-click. Windows builds are not code-signed: SmartScreen needs **More info → Run anyway**,
and the publisher will show as unknown.

## What it is

- A **local-first desktop brief**: data, keys and briefs stay on your own machine; there is no server
- For people with five minutes a day who want to know what *actually changed* in a field
- Organized as **domain → topic**: a domain groups topics; each topic has its own sources, schedule and brief
- **AI is the default example** (sources and prompts ship tuned for it); the domain/topic/source model is
  generic — fashion, chips or policy work the same way once you add sources

## What it is not

- Not a news aggregator: it aims for **few and precise**, 15–24 items per issue
- Not an online service: no account, no cloud sync
- Not a general reader: it keeps titles, one-line interpretations and links; no full-text extraction
- Not a chatbot: the built-in chat only asks and summarizes today's brief

## Why Meerkat

- **Local by design** — no account, no telemetry; keys are encrypted on disk and your data is one SQLite file
  you can back up or delete
- **Only the delta** — a 48-hour window, scoring and cross-day dedupe, so an issue is 15–24 items, not a feed
- **Domain → topic** — a domain groups topics in data; the sidebar itself is one flat topic list
- **Never a blank page** — without a model it produces a links-only digest, and unhealthy sources are visible and replaceable

## Features

### One brief per day

Collects over a 48-hour window, scores and dedupes, then has a model write
"three-line overview + per-section items + one closing line". With no model configured it degrades to a
titles-and-links digest instead of failing.

### Domain → topic

The sidebar is a flat list of topics; global navigation lives in a persistent icon rail on the far left
(today, tracking, search, history, sources, videos, weekly review, entities, settings). Clicking a topic
switches to it, and `⌘1–9` jumps directly. Outside today the sidebar only appears when it adds something
the content does not have — tracking filters and recent searches; source, history, settings, video,
review and entity pages use the full width.
**New topics start with 8 recommended sources** instead of copying every source.
A **Hacker News** topic (HN source only) is also pre-seeded on first launch; deleting it keeps it deleted. Built-in topics are declared in [topic-presets.json](resources/topic-presets.json); adding one is a config change, documented in [docs/TOPIC-PRESETS.md](docs/TOPIC-PRESETS.md).

![Choosing topics when adding a source](docs/assets/ui-source-topic-picker.png)

### Compared with yesterday

`New / Progressed / Not repeated again` three numbers under the header, expandable to the exact items.

### Search, past briefs and reading state

FTS5 full-text search (with section, source, time filters, highlighting and sorting); past briefs by date;
read / saved / hidden flags are persisted and mapped back to item ids by URL.

### Source management

Sources are global (health is per source); membership is many-to-many per topic. The sources page shows
consecutive failures and unstable feeds, and suggests replacements. When adding a source you pick the topics
(grouped by domain) and get an explainable rule-based recommendation. In settings you can search, tick, or use
**✨ recommended for this topic** to fill gaps. Sources can be exported as a JSON pack (with topic membership)
and imported on another machine or for a new topic; see [docs/SOURCE-PACK.md](docs/SOURCE-PACK.md).

### Prompt trials

Before saving a style, run it against the topic’s recent material: preview the brief, see citation/link-rate/section metrics, then save a 1–5 rating with notes.

### Selection policy

Each topic can tune its own window (default 48h), candidate cap, target item range, enabled sections, and boost/suppress keywords. Changes apply to the next collect/compose and are injected into the prompt as target counts and section list.

### Comments and event timelines

Every item can be commented on, and selecting text in the brief pops up "ask the agent / track" so the
selection goes straight into the conversation. Mention `@agent` and it first works out what you want:
a quick answer, a one-off timeline, or ongoing tracking.

- **Ask**: answers from the item and its related coverage, no story created
- **Timeline**: turns the reports it already has into one timeline
- **[有实质进展再告诉我](docs/WATCH.md)**：从条目、事件或评论开始跟踪。可以等待明确变化、指定条件、核对反证，或将进展留到周回顾。
- **跟踪页** 可以指定关键来源，对照上次有效检查、最近材料和未提醒的原因。即时进展在「今日」按主题保留到逐条标为已看。仅周汇总的进展不会打扰你。

The timeline itself: a current-state line, node/report counts and phase chips, newest first by default, then events with sources, time gaps and open questions. A full-screen view shows the whole timeline with a source summary. Without a model — or when the
model output fails citation checks — it falls back to a plain date-grouped version.

![A timeline requested from a comment](docs/assets/ui-item-timeline.png)

### Brief styles

Edit the prompt directly in Settings → Briefing style. Preview variables or try the draft on recent material before saving. The first save creates a local copy of the built-in template for the current topic. Restoring the default keeps the custom profile and its version history. The app still enforces hard rules and validates links.

### AI chat

Bottom-right panel (`⌘J`): ask and summarize today's brief, switching between configured providers. One thread
per topic per day; context carries the brief and history, not the raw material. Reordering the brief is
deferred to P2.

![AI chat over the day's brief](docs/assets/ui-chat.png)

### Video reports

Add a YouTube creator (`@handle` or channel URL), pick one of their latest 12 videos, and get a local
Markdown report: a "worth watching / clips only / skip" verdict, key points with timestamps, chapters,
and the complete caption transcript. Only videos with captions are supported; there is no ASR fallback,
and the report never rewrites the caption text with the model. Reports can be copied or exported as
Markdown under `Documents/Meerkat/视频解读/`.

### Decision notes and weekly review

On any brief item, write a short local note: what it changes, what you plan to do, what signal would
prove you wrong. The weekly review collects the last seven days of notes alongside brief/no-change
counts, so the product is not only a reading surface but a decision log. Notes stay in local SQLite.

### Account and sign-in

Optional Supabase Auth (bring your own project): email/password registration and GitHub OAuth, with
the session kept in the main process and encrypted by the OS keystore. Sign-in is not required for
local use, and **data sync is not implemented yet**; the account currently only establishes identity.
Setup and desktop callback flow: [docs/AUTH.md](docs/AUTH.md).

The settings page can deliver each scheduled brief to a Feishu, Slack, Discord, or generic webhook:
three highlights when something changed, one honest line when nothing did. Webhook URLs stay in the
local SQLite database. An optional SMTP path sends the same digest by email; the SMTP password is
encrypted with the OS keystore and never returned to the renderer.

### Phone reading

The today page's **Phone reading** button starts a temporary LAN-only HTTP server with a random
token and a mobile-friendly snapshot of the brief. Open the URL on a phone on the same Wi-Fi; it
expires after 30 minutes or when sharing stops. Nothing is uploaded.

### Entities

**Entities** groups the archive by company/person instead of by day: OpenAI, Anthropic, NVIDIA,
Sam Altman, Jensen Huang, and 34 more. Matching uses a local alias catalogue, not model extraction;
the page shows a dated timeline of related items and their sources. The index is rebuilt on first
launch and incremented after each daily run. Items are also tagged by rule-based event type
(funding/product/layoff/regulation/security/research/partnership), with a this-week-vs-last-week
count. Event cards open a full event page with a dated timeline, an event-level judgment, and the
judgments already written on linked items. Event cards can be merged (select two or more), an event
can be split by selecting items, and manual events can be reverted to automatic ones. Any event can
be turned into a tracking story in one click. Entities can be added, renamed, re-aliased, or deleted
locally; re-aliasing rebuilds the index. Event-level judgments appear in the weekly review, and an
event page opens a dedicated event thread: the event judgment is pinned in the comment panel and also
included in the agent context.

### Trust signals

Each item carries a rule-based **fact / inference / rumor** chip. The brief header reports source
diversity, the largest source share, an “unsupported” rate defined narrowly as items with no trace
evidence, and sentence-level citation coverage. “Every claim” opens a per-sentence binding; the
optional **semantic check** asks the current model to choose only from the candidate URLs, returning a
confidence and reason. These are prompts for verification, not a claim of fact-checking; see
[docs/TRUST.md](docs/TRUST.md).

### Update notice

The app checks the latest GitHub Release at startup, when a window is shown again, and hourly while
running (a successful check is reused for 24 hours; a failed check retries after about an hour). When a
newer version exists, a small **download icon with a red dot** appears at the bottom of the left
navigation rail. Clicking it opens a compact card with the version, changelog preview, and the
installer matching this device and architecture; if no asset matches, it opens the Release page.

**Download** opens the right dmg / exe directly in the system browser. The app still does not install or
replace itself. The macOS builds are signed and notarized; the Windows builds are still unsigned. Quit
Meerkat before installing: on macOS open the dmg and drag the app to Applications; on Windows run the
installer and choose **More info → Run anyway** at SmartScreen. Data migrates automatically. Settings →
About has a manual check and the full release notes.

### Export

Markdown / HTML / PDF / rich text, written to `Documents/Meerkat/`.

## Quick start

### Requirements

- Node 20+, pnpm 11
- macOS or Windows; native modules (better-sqlite3) are compiled on first install

```bash
pnpm install
pnpm dev          # development (electron-vite)
```

Packaging:

```bash
pnpm build        # builds out/ only
pnpm dist         # Windows NSIS installer (see electron-builder.yml)
# macOS local check: pnpm exec electron-builder --mac --dir
```

### Terminal / scripts

The same SQLite database is readable without Electron:

```bash
pnpm brief list --topic ai
pnpm brief show --topic ai --date 2026-11-16
pnpm brief export --topic ai --date 2026-11-16 --out ./brief.md
pnpm brief search "LangChain"
```

`--json` is available for `list` and `search`; `--db` overrides the default userData path.
The CLI only reads data and does not write to the app database.

### First launch

Onboarding is a single screen: pick a few directions → the first brief is generated immediately
(about 1–2 minutes). Missing topics are created with recommended sources; a library that already has data
skips onboarding. The run shows per-source progress, and Today offers a one-time "connect a model" prompt
when none is configured. After that it runs on schedule; the header's **Update** button triggers a run manually.

### Three environment pitfalls

1. **`ELECTRON_RUN_AS_NODE=1`** turns Electron into plain Node (fails with `bad option: --no-sandbox`).
   Unset it before launching: `env -u ELECTRON_RUN_AS_NODE ...`
2. **better-sqlite3 must be rebuilt for Electron's ABI**: `pnpm rebuild:native`
   (= `electron-builder install-app-deps`), otherwise it crashes on launch.
3. **Slow networks (e.g. in China)**: set
   `ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/`, and for node-gyp headers
   `npm_config_disturl=https://npmmirror.com/mirrors/node/`.

Full reproduction steps: [docs/HISTORY.md](docs/HISTORY.md) (Chinese).

## Usage

### Domains, topics, sources

- Settings → **Domains** manages groups; **Topics** are grouped by domain and each row has **Sources**
  to jump to its source list
- A topic's sources can be searched, ticked, or filled from recommendations; selecting all warns that the
  topic will duplicate others
- **New source** on the sources page asks for type/URL/tier/section and which topics to join

### Schedule and manual runs

Each topic defaults to 08:30; a missed slot is caught up within **6 hours**.
Settings lets you change times, disable the schedule, run now or cancel. The tray menu shows the next run;
a notification appears when it finishes.

### Models and keys

- Providers: DeepSeek, OpenAI, Anthropic (the first two use the OpenAI-compatible protocol, Anthropic uses Messages)
- Keys are encrypted per provider under `userData` (`secret.bin` / `secret-<provider>.bin`), or come from
  `DEEPSEEK_API_KEY` / `OPENAI_API_KEY` / `ANTHROPIC_API_KEY`
- One-click import from a local DeepSeek Harness credentials file
- Composition prefers DeepSeek → OpenAI → Anthropic; a provider's model id can be overridden in settings

### Where the data lives

| Content | Location |
|---|---|
| Database | `app.getPath('userData')/meerkat.db` (macOS `~/Library/Application Support/Meerkat`; Windows `%APPDATA%\Meerkat`) |
| Keys | encrypted files in the same directory |
| Logs | `logs/main.log` in the same directory |
| Exports | `Documents/Meerkat/` |

## Architecture

```
renderer (React)  ──IPC──▶  main (Electron assembly)
                                │
                    app (use cases: collect / compose / chat)
                                │  depends on ports only
                    core (domain / pipeline / policy / ports, pure)
                                ▲
              adapters (sqlite / sources / llm) implement the ports
```

| Layer | Path | Responsibility |
|---|---|---|
| core | `src/core` | Domain model, scoring and dedupe, prompt context, port interfaces; imports no adapters |
| app | `src/app` | Use cases: collection, composition, recommendations, diagnostics; depends only on core ports |
| adapters | `src/adapters` | SQLite repositories, source fetchers, OpenAI/Anthropic protocols, composer |
| main | `src/main` | Electron assembly, IPC, scheduler, tray, export, keystore |
| renderer | `src/renderer` | React UI; talks to main only through `window.meerkat` |

**Data model (schema v5)**: `sources` / `topics` / `topic_sources` / `domains` / `items` / `briefs` /
`brief_items` / `domain_briefs` / `item_flags` / `chat_threads` / `chat_messages` / `runs` / `settings`.
Migrations are driven by `PRAGMA user_version` and only ever add.

**IPC conventions**: inputs are validated with zod at the boundary; long tasks push progress via events;
handlers return a Result shape instead of throwing into the renderer. Repository interfaces are synchronous
(better-sqlite3 is synchronous).

## Quality

| Item | Status |
|---|---|
| Tests | `pnpm test` 覆盖单元测试、界面交互、本地 HTTP 和脚本验收 |
| Types | `pnpm typecheck` 检查主进程、渲染进程和测试代码 |
| Build | `pnpm build` passes; `pnpm dist` produces the Windows installer |
| Real-device verification | Every feature was checked with screenshots; record in [docs/VERIFICATION-RESULT.md](docs/VERIFICATION-RESULT.md) (Chinese) |

Common commands: `pnpm dev` / `pnpm test` / `pnpm typecheck` / `pnpm build` / `pnpm dist` /
`pnpm brief` (read/export briefs from the terminal) / `pnpm run-once` (collect once) /
`pnpm compose-once` (compose once) / `pnpm prep-schedule` (seed schedule data).

**自检与数据隔离**　`pnpm verify:app` 只读检查已有用户库，首次运行前不会创建用户库。桌面自检在用户数据目录内新建独立的临时库，`pnpm verify:node` 则使用系统临时目录。迁移、种子源、中文检索和标志位写入均在临时库验证，结束后清理。自检不会替用户完成首启引导或迁移旧库。

**成稿验收**　`pnpm run-once` 采集到 `data/meerkat.db`。`pnpm compose-once --topic ai` 使用该库的主题素材，按桌面重写流程保存简报与引用。命令行沿用 DeepSeek 配置，没有密钥时可本地聚合。拒稿或保留已有正文时不导出，退出码为 1。

主题可填 ID 或唯一名称，省略时取第一个主题。可用 `--out-dir` 指定 Markdown 目录（默认 `out`），用 `--db` 指定已有数据库。成稿命令会写入指定的库，请使用验收库。`brief` 默认读取桌面库，核对验收结果时请指定同一个库。

```sh
pnpm brief list --db data/meerkat.db --topic ai
pnpm brief show --db data/meerkat.db --topic ai
```

**运行与打包自检**　`pnpm verify:electron` 检查主进程与图标解码。`pnpm verify:packaged [目录]` 默认检查 `release/win-unpacked`，也可传入包含 `resources` 的解包目录。必要文件缺失或为空、包内 SQLite 无法加载、FTS5 中文子串查询失败时，命令均以非零状态退出。

## Known limitations

- **Windows installer**: `electron-builder.yml` is ready, but the NSIS installer is not yet verified on a
  physical Windows machine (CI builds it)
- **Menu bar shows "Electron" in development**: the macOS app name comes from the bundle's `Info.plist` and
  cannot change at runtime; the packaged `Meerkat.app` is fine (the Dock icon is fixed in dev via
  `app.dock.setIcon`)
- **Single instance**: launching again focuses the existing window; no side-by-side
- **AI chat is not streaming**; reordering is P2
- **Updates are a notice, not an in-app installer**: the app opens the matching installer, but installation is still manual
- **macOS distribution needs a Developer ID**: unsigned/ad-hoc builds can be refused by AMFI (see Download)

## Docs

Most design docs are currently written in Chinese.

| File | Content |
|---|---|
| [PRODUCT.md](PRODUCT.md) | Users, positioning, constraints |
| [ARCHITECTURE.md](ARCHITECTURE.md) | Layers and seams |
| [DESIGN.md](DESIGN.md) | Feature design and data flow |
| [docs/VISUAL-WORLD.md](docs/VISUAL-WORLD.md) | Visual spec: colors, type scale, layout rules |
| [docs/AI-CHAT.md](docs/AI-CHAT.md) | AI chat design and status |
| [docs/SOURCE-PACK.md](docs/SOURCE-PACK.md) | Source pack export/import format and rules |
| [docs/DOMAIN-TOPIC-MODEL.md](docs/DOMAIN-TOPIC-MODEL.md) | Evaluating the domain/topic model |
| [docs/TOPIC-NAV.md](docs/TOPIC-NAV.md) / [docs/DOMAIN-PLACEMENT.md](docs/DOMAIN-PLACEMENT.md) | Navigation research and trade-offs |
| [docs/HARNESS.md](docs/HARNESS.md) | Local agent harness research (deferred) |
| [docs/TODO.md](docs/TODO.md) | TODOs, limitations and engineering debt |
| [docs/FEEDBACK.md](docs/FEEDBACK.md) | Feedback triage and fix flow |
| [docs/VERIFICATION-RESULT.md](docs/VERIFICATION-RESULT.md) | Raw real-device verification records |
| [docs/EVENT-TIMELINE.md](docs/EVENT-TIMELINE.md) | Item comments and event timelines (P0) |
| [docs/RELEASE.md](docs/RELEASE.md) | Release process and artifacts |
| [docs/HISTORY.md](docs/HISTORY.md) | P1–P4 development log (archived) |

## Development conventions

- **Commit messages in English** (imperative subject, body explains why); code comments, docs and UI copy in
  Chinese (enforced by `.githooks/commit-msg`, enable with `git config core.hooksPath .githooks`)
- Run `pnpm test` and `pnpm typecheck` before committing; UI changes need a screenshot, not just types
- Architecture rules: `core` imports no adapters; `app` depends only on core ports; `main` does the assembly
- One implementation per behavior (the desktop "Run now" and scripts share the same `runCollect`)

## License

[MIT](LICENSE) © 2026 husleng24
