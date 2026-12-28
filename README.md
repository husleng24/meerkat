# Meerkat

**English** · [简体中文](README.zh-CN.md)

**One daily brief from your sources. Alerts when a story develops.**

Meerkat is a local-first desktop app for following blogs, news feeds and product releases. Check the original sources, track what changes and revisit your decisions at the end of the week.

**The interface and generated briefs are in Chinese.** No account required.

[**Download v0.2.2**](#download) · [Get your first brief](docs/USAGE.en.md#generate-your-first-brief) · [Data and privacy](docs/DATA.en.md)

![Today's brief with three highlights and the source behind a story about offline editing in a notes app](docs/assets/v0.2.2-brief.png)

*Meerkat v0.2.2 on Windows with demo data. The three highlights and commentary shown here require a model key.*

## Download

| Windows x64 | macOS |
| --- | --- |
| [Installer](https://github.com/husleng24/meerkat/releases/download/v0.2.2/Meerkat-0.2.2-x64.exe) · [Portable](https://github.com/husleng24/meerkat/releases/download/v0.2.2/Meerkat-0.2.2-portable.exe) | [Apple Silicon](https://github.com/husleng24/meerkat/releases/download/v0.2.2/Meerkat-0.2.2-arm64.dmg) · [Intel](https://github.com/husleng24/meerkat/releases/download/v0.2.2/Meerkat-0.2.2-x64.dmg) |

The macOS builds are signed with Developer ID and notarized by Apple. Windows builds are unsigned, so SmartScreen may flag an unknown publisher. Check the [release page](https://github.com/husleng24/meerkat/releases/tag/v0.2.2). Upgrading from v0.2.1? Read [Backup and recovery](docs/DATA.en.md#upgrades-and-recovery) first.

**On first launch**, choose a topic, review the suggested sources and [key notice](#models-and-keys), then click 生成第一份简报. Without a model key, you can still read headlines, open links, track changes and save decisions.

## Can you take notes offline on your next flight?

You fly on Friday. On Monday morning, your brief says your favorite notes app is testing offline editing. For now, it’s invite-only.

On the story card, click **有实质进展再告诉我** (Notify me when something changes), then 开始跟踪 (Start tracking).

On Tuesday, the same beta announcement turns up again. Meerkat stays quiet. On Thursday, one of your feeds announces that offline editing is available to everyone. An update appears at the top of your brief. Open the original to check whether your device is supported.

No alert yet? [Tracking (跟踪)](docs/USAGE.en.md#follow-a-story) shows when Meerkat last checked, what it found and which feeds failed.

## Models and keys

Meerkat stores briefs, tracking history and decisions on your device. Fetching updates contacts your sources. **If Meerkat finds a key, it may send article titles, summaries and links to a model provider on the first run.** See [where keys come from and what gets sent](docs/DATA.en.md#models-and-keys).

## Explore further

- [User guide](docs/USAGE.en.md) · Topics, feeds, schedules, prompts, delivery and export
- [Data and privacy](docs/DATA.en.md) · Model requests, local files, sharing and migration
- [Development guide](docs/DEVELOPMENT.en.md) · Run from source, use the CLI, test, package and troubleshoot

If Meerkat helps you spend less time refreshing feeds, consider starring the project.

[MIT license](LICENSE) · [Release notes in Chinese](docs/releases/v0.2.2.md) · [Report an issue](https://github.com/husleng24/meerkat/issues)
