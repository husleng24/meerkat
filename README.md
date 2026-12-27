# Meerkat

**English** · [简体中文](README.zh-CN.md)

**See what changed in any field, effortlessly.**

Meerkat is a local-first desktop briefing app. The morning brief is designed for a five-minute scan. Check the original sources before deciding what to do, then revisit your choices at the end of the week.

![Sidebar: topics grouped by domain](docs/assets/ui-two-level-sidebar.png)

> See [what changed in v0.2.2](docs/releases/v0.2.2.md). [Offline evaluation](docs/RECHECK-EVALUATION.md) covers fixed examples. Real-world usefulness remains an open question for the [planned user trial](docs/TRIAL.md).

## Download

Download **v0.2.2** for your device. Other builds are listed under [Releases](https://github.com/husleng24/meerkat/releases).

| Platform | File |
|---|---|
| macOS (Apple Silicon) | [Meerkat-0.2.2-arm64.dmg](https://github.com/husleng24/meerkat/releases/download/v0.2.2/Meerkat-0.2.2-arm64.dmg) |
| macOS (Intel) | [Meerkat-0.2.2-x64.dmg](https://github.com/husleng24/meerkat/releases/download/v0.2.2/Meerkat-0.2.2-x64.dmg) |
| Windows (installer) | [Meerkat-0.2.2-x64.exe](https://github.com/husleng24/meerkat/releases/download/v0.2.2/Meerkat-0.2.2-x64.exe) |
| Windows (portable) | [Meerkat-0.2.2-portable.exe](https://github.com/husleng24/meerkat/releases/download/v0.2.2/Meerkat-0.2.2-portable.exe) |

Both macOS builds are signed with a Developer ID and notarized by Apple. The Windows builds are unsigned. SmartScreen may show an unknown publisher. Check the download source before installing.

**Upgrading from v0.2.1** creates a local backup and migrates the database from v35 to v37. To downgrade, [restore a compatible backup](docs/RECOVERY.md) before reopening v0.2.1.

## What it is

- A **local-first desktop brief** with a local archive. See [external data flows](#models-and-keys) before generating a brief.
- For people with five minutes a day who want to know what *actually changed* in a field
- Organized as **domain → topic**: a domain groups topics; each topic has its own sources, schedule and brief
- **AI is the default example** (sources and prompts ship tuned for it); the domain/topic/source model is
  generic — fashion, chips or policy work the same way once you add sources

## How it works

- **Local archive**. Briefs live in SQLite. Local use needs no account. Optional sign-in provides identity only. See [Recovery](docs/RECOVERY.md) for backup and restore.
- **Selection**. A 48-hour window, scoring and cross-day deduplication aim for 15–24 items by default. You can tune the range per topic.
- **Evidence**. Review sources, ask about a brief, item or event, and record a judgment. With no model key, you can still use the local digest and product tracking.

## Features

### One brief per day

Collects over a 48-hour window, scores and dedupes, then has a model write
"three-line overview + per-section items + one closing line". With no model configured it degrades to a
titles-and-links digest instead of failing.

### Domain → topic

The sidebar is a flat list of topics; global navigation lives in a persistent icon rail on the far left
(today, tracking, search, history, sources, videos, weekly review, entities, settings). Clicking a topic
switches to it, and `⌘1–9` jumps directly. Tracking and search show filters and recent searches in the
sidebar. Settings groups controls under Briefs, App and Help, with a dropdown in narrow windows.
Sources, history, videos, review and entities use the full width.
**New topics start with 8 recommended sources** instead of copying every source.
A **Hacker News** topic (HN source only) is also pre-seeded on first launch; deleting it keeps it deleted. Built-in topics are declared in [topic-presets.json](resources/topic-presets.json); adding one is a config change, documented in [docs/TOPIC-PRESETS.md](docs/TOPIC-PRESETS.md).

![Choosing topics when adding a source](docs/assets/ui-source-topic-picker.png)

### Compare two editions

The comparison lists items absent from the previous edition, mentioned again, or absent from the current edition. It matches links and similar headlines and may miss pairs if both changed. Check the sources for substantive changes.

### Decide whether to retest an upgrade

1. Select **Track product** (跟踪产品) below the first brief or in Tracking. Choose Claude Code or Codex CLI and a topic. Review the official source, scope and schedule before confirming.
2. Today highlights the most recent stable release by publication time. Expand the batch to see earlier releases and original notes. In Tracking → **Review and record** (复核与记录), enter your installed version for a separate list of higher numeric versions in the local archive.
3. By default Meerkat groups releases. For Claude Code it can also check whether official notes explicitly announce general availability of MCP server skills or event subscriptions. Verify custom requirements and your deployment environment manually. If evidence is incomplete, check the last complete scan and run the topic again. Conditions leave the alert schedule unchanged.
4. Once there is official evidence, record a reason and choose **Schedule a retest**, **Wait**, or **No action needed**. These choices record intent only. Marking an update as seen clears it from the reading queue independently. Explicit corrections appear separately, including for previously seen versions, earlier releases in the batch and sources used in past decisions.
5. Preview **Copy public explanation** (复制公开说明). It includes only public evidence and verification notices by default. Tick the box to include your last choice and private note. Copying writes to the clipboard. See [Tracking](docs/WATCH.md) for more examples.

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
- **[Track changes](docs/WATCH.md)** from an item, event or comment. Wait for specific changes, check counterevidence or save updates for the weekly review.
- **Tracking** shows the key sources, last successful check, recent coverage and reasons for withholding an alert. Updates stay in Today until marked as seen. Weekly-only updates appear in the review.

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

Write down the impact of a brief item, the next step or a signal that would change your mind. Weekly review covers today and the preceding six days in Beijing time. It collects item and event notes, brief and no-change counts, tracking updates and product decisions. Revisit the original conditions, evidence and corrections, or return to Tracking to resolve open questions.

### Account and sign-in

Local use requires no account. **Briefs and settings stay on this device.** To sign in by email or
GitHub, connect your own project in **Settings → Account → Configure Supabase**. The main process
holds the session and uses the OS keystore to encrypt it on disk.
See [docs/AUTH.md](docs/AUTH.md) for setup and the desktop callback flow.

### Scheduled delivery

When enabled, webhook and SMTP delivery send the scheduled topic name, date, highlights (possibly including source links) or a coverage notice. Use HTTPS for webhooks. Plain HTTP exposes the address and digest.

Open **View delivery history** in Today or go to **Settings → Daily push → Scheduled brief delivery history** (设置 → 每日推送 → 定时简报交付记录). Each topic retains up to 90 editions per channel. Manual runs and tests are separate. A failed delivery leaves the saved brief and the other channel intact.

- Filter by **Needs attention** (待处理) to send a pending edition or retry a failed attempt. Only the original summary goes to the selected channel. Disabling the channel or changing its destination blocks the retry.
- Webhook requests have a 15-second deadline. SMTP allows up to 45 seconds per send. If a timeout or interruption leaves the result unknown, check the destination first. Confirm the risk of a duplicate before resending. An accepted request still needs confirmation at the receiving end.

Webhook addresses are encrypted with the OS keystore before storage in SQLite. Settings show a fingerprint. Leave the field empty to keep the address, enter a replacement or explicitly clear it. Legacy plaintext stays in place until a replacement decrypts correctly. If migration fails, unlock the OS key store and reload the configuration. Sending stays paused meanwhile. Older backups may include plaintext. Keep them private and rotate the webhook if needed.

Enter a single recipient email address without a display name. SMTP uses implicit TLS when selected and requires STARTTLS otherwise. The password is encrypted separately. Re-enter it when changing the SMTP host or username, or if a [restored backup](docs/RECOVERY.md) references a different password version.

### Phone reading

The today page's **Phone reading** button starts a temporary LAN-only HTTP server with a random
token and a mobile-friendly snapshot of the brief. Open the URL on a phone on the same Wi-Fi; it
expires after 30 minutes or when sharing stops. Anyone able to reach the device with this link can read the snapshot over plain HTTP. Share only on a trusted network.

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

**Download** opens the installer in your system browser. Quit Meerkat from the tray before installing manually. Check the release notes for signing and verification details specific to that build. Settings → About & Feedback offers a manual update check and the full notes.

### Export

Markdown / HTML / PDF / rich text, written to `Documents/Meerkat/`.

## Quick start

### Requirements

- Use Node 24 and the pnpm 11 version pinned in `package.json` to match CI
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

Choose one direction, review the source preview and key disclosure, then generate your first brief or skip. Meerkat creates missing topics with recommended sources. Existing libraries skip onboarding. The run shows progress by source. Use **Update** in Today to start a manual run.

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

- Open **Settings → Topics & Domains**. Use **Choose sources** on a topic to edit its sources or
  **Manage** to rename it, edit its focus or delete it
- Expand **Manage domains** below the list to edit groups
- A topic's sources can be searched, ticked, or filled from recommendations; selecting all warns that the
  topic will duplicate others
- **New source** on the sources page asks for type/URL/tier/section and which topics to join

### Schedule and manual runs

Each topic defaults to 08:30. Meerkat catches up on a missed slot within **6 hours**.
Use **Settings → Daily schedule** to change or disable the time and **Run & export** to start or
cancel a run. The tray menu shows the next run.

Ordinary source HTTP requests default to 25 seconds per attempt. Model requests allow 180 seconds each, including reading the response. A run may involve several requests or retries. On model timeout or a missing valid citation in a body card, Meerkat keeps the existing edition or shows a local preview if none exists for the day. The preview stays local. A topic failure lets other topics proceed. Cancelling stops the remaining topics in that run.

### Models and keys

- Providers: DeepSeek, OpenAI, Anthropic (the first two use the OpenAI-compatible protocol, Anthropic uses Messages)
- Keys are encrypted per provider under `userData` (`secret.bin` / `secret-<provider>.bin`), or come from
  `DEEPSEEK_API_KEY` / `OPENAI_API_KEY` / `ANTHROPIC_API_KEY`
- For each provider the encrypted key takes priority over its environment variable. DeepSeek also automatically reads `~/.dsh/.credentials.yaml` as a fallback, even without explicit import. Removing a stored key can re-enable these fallbacks.
- Composition prefers DeepSeek → OpenAI → Anthropic; a provider's model id can be overridden in settings

Collection visits the selected sources and update checks contact GitHub. With a usable key, even the first brief can send the topic, prompt, candidate titles, summaries, links, sources, timestamps and scores to the model provider. Chat sends questions, recent conversation and relevant material. **Event chat includes the saved personal judgment for that event.** Video, timeline and citation tools may send captions, related reports or cited passages. Without credentials or sign-in you can still collect, read an aggregate, save judgments and review them locally.

Feedback and diagnostic files are generated locally. Feedback includes diagnostic details only when selected. Review all text, names and logs before sharing. Pattern matching cannot recognize every private detail.

### Where the data lives

| Content | Location |
|---|---|
| Database | `app.getPath('userData')/meerkat.db` (macOS `~/Library/Application Support/Meerkat`; Windows `%APPDATA%\Meerkat`) |
| Pre-migration backups | `meerkat.db.backups/` alongside the database |
| Credentials | model keys and SMTP passwords in encrypted files, webhook addresses encrypted in SQLite |
| Logs | `logs/main-YYYY-MM-DD.log` in the same directory |
| Exports | `Documents/Meerkat/` |

Meerkat creates a verified backup only before migrating an existing database schema. It keeps up to three copies and stops the upgrade if the backup fails. Before restoring, quit from the tray and preserve the entire data directory. Never mix a database with another copy’s WAL files. Restoring rolls data back to the snapshot. Verify recent decisions and delivery history offline before reconnecting. See the [recovery instructions](docs/RECOVERY.md).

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

**Selected database tables** include `sources` / `topics` / `topic_sources` / `domains` / `items` / `briefs` /
`brief_items` / `domain_briefs` / `item_flags` / `chat_threads` / `chat_messages` / `runs` / `settings`.
The [migration list](src/adapters/store-sqlite/schema.ts) defines the supported `PRAGMA user_version`.

**IPC conventions**: inputs are validated with zod at the boundary; long tasks push progress via events;
handlers return a Result shape instead of throwing into the renderer. Repository interfaces are synchronous
(better-sqlite3 is synchronous).

## Quality

| Item | Status |
|---|---|
| Tests | `pnpm test` covers units, interface interactions, local HTTP and scripts |
| Types | `pnpm typecheck` checks the main process, renderer and tests |
| Build | `pnpm build` builds the app and `pnpm dist` packages Windows installers |
| Tracking and decisions | [Offline replay and fixed cases](docs/RECHECK-EVALUATION.md) cover grouped releases, scope, corrections and repeat checks |
| Device checks | Consult [verification records](docs/VERIFICATION-RESULT.md) and [installation checks](docs/RELEASE.md) by version and platform |

Common commands: `pnpm dev` / `pnpm test` / `pnpm typecheck` / `pnpm build` / `pnpm dist` /
`pnpm brief` (read/export briefs from the terminal) / `pnpm run-once` (collect once) /
`pnpm compose-once` (compose once) / `pnpm prep-schedule` (seed schedule data).

**Self-checks**. `pnpm verify:app` inspects an existing user database read-only. It tests writes in a separate temporary database. `pnpm verify:node` uses the system temporary directory. These checks do not complete onboarding or migrate an existing user database.

**Composition checks**. `pnpm run-once` collects into `data/meerkat.db`. `pnpm compose-once --topic ai` writes the brief and its citations to that database using the desktop rewrite flow. It uses DeepSeek or local aggregation if no key is configured. Rejected drafts and runs that retain an existing edition exit with code 1 without exporting.

Specify a topic ID or unique name, or omit it to select the first topic. `--out-dir` sets the Markdown output directory (default `out`). `--db` selects an existing database. Use a dedicated test database because composition writes to it. Point the read-only `brief` command at the same database to inspect the result.

```sh
pnpm brief list --db data/meerkat.db --topic ai
pnpm brief show --db data/meerkat.db --topic ai
```

**Packaged checks**. `pnpm verify:electron` checks startup and icon decoding. `pnpm verify:packaged [path] [architecture]` launches the packaged app in isolation and checks the runtime, SQLite and Chinese FTS5 search. The default path is `release/win-unpacked`. See [release checks](docs/RELEASE.md) for platform-specific instructions.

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
