# Meerkat

**English** · [简体中文](README.zh-CN.md)

**One daily brief from your sources. Alerts when a story develops.**

Meerkat is a local-first desktop app for macOS and Windows. **The interface and generated briefs are in Chinese.** No account required.

- **See what changed.** Meerkat groups blog posts, news and product announcements by topic, filters out duplicates and lets you compare briefs.
- **Follow a story.** Meerkat checks new reports for developments and puts updates at the top of your brief.
- **Check the evidence.** Read the original, record your decision and revisit both in your weekly review.

[**Download v0.2.2**](#download) · [Get your first brief](docs/USAGE.en.md#generate-your-first-brief) · [Data and privacy](docs/DATA.en.md)

![Today's brief with three highlights and the source behind a story about offline editing in a notes app](docs/assets/v0.2.2-brief.png)

*Meerkat v0.2.2 on Windows with demo data. Highlights and commentary require an AI model key.*

## When is a story worth another look?

In the brief above, a notes app is testing offline editing with a few users. You follow the story to find out when it launches.

The same beta announcement appears again. Meerkat stays quiet. When a feed reports the launch, your brief flags the update and links to the announcement so you can check device support.

Tracking relies on the reports Meerkat collects and can miss updates or raise false alarms. No alert? [Tracking (跟踪)](docs/USAGE.en.md#follow-a-story) shows the last check and any failed feeds.

## Download

| Windows x64 | macOS |
| --- | --- |
| [Installer](https://github.com/husleng24/meerkat/releases/download/v0.2.2/Meerkat-0.2.2-x64.exe) · [Portable](https://github.com/husleng24/meerkat/releases/download/v0.2.2/Meerkat-0.2.2-portable.exe) | [Apple Silicon](https://github.com/husleng24/meerkat/releases/download/v0.2.2/Meerkat-0.2.2-arm64.dmg) · [Intel](https://github.com/husleng24/meerkat/releases/download/v0.2.2/Meerkat-0.2.2-x64.dmg) |

The macOS builds are signed and notarized. Windows builds are unsigned, so SmartScreen may flag an unknown publisher. Check the [official release page](https://github.com/husleng24/meerkat/releases/tag/v0.2.2).

On first launch, choose a topic, review the suggested sources and [key notice](#models-and-keys), then click 生成第一份简报 (Generate first brief).

## Models and keys

Meerkat stores briefs and personal notes locally. Fetching new material requires an internet connection.

- **Without a key**, you can read headlines, open sources, track stories and save decisions.
- **If Meerkat detects a key**, it may send article titles, summaries, links and other material to a model provider, even for your first brief. [What gets sent](docs/DATA.en.md#models-and-keys)

## More resources

[User guide](docs/USAGE.en.md) · [Upgrades and recovery](docs/DATA.en.md#upgrades-and-recovery) · [Development guide](docs/DEVELOPMENT.en.md) · [Release notes in Chinese](docs/releases/v0.2.2.md) · [Report an issue](https://github.com/husleng24/meerkat/issues) · [MIT license](LICENSE)

If Meerkat helps you spend less time refreshing feeds, consider starring the project.
