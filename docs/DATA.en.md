# Data, models and sharing

[Back to Meerkat](../README.md) · [User guide](USAGE.en.md) · [简体中文](DATA.md)

Meerkat keeps briefs, tracking history and personal judgments on this device. You can collect stories, read a local digest, track products and revisit your judgments without an account or model key. **Collection contacts the sources you select. Update checks contact GitHub.**

## Models and keys

**If Meerkat finds a key, even your first brief can trigger a model request automatically.** For drafting, it checks DeepSeek, OpenAI and Anthropic in order and uses the first provider with a key. You can override each provider’s model ID in Settings.

| Action | What the model provider may receive |
| --- | --- |
| Generate a brief or try a prompt | Topic, prompt and candidate titles, summaries, links, sources, timestamps and scores |
| Ask about a brief, item or event | Question, recent conversation and relevant material. **Event chat also includes your saved judgment for that event** |
| Analyze a video or build a timeline | Video captions or related reports |
| [Check citations](TRUST.md) | Claims and quoted passages |

For each provider, Meerkat checks its encrypted local file first, then the environment variable.

| Provider | Local key file | Environment variable | Protocol |
| --- | --- | --- | --- |
| DeepSeek | `secret.bin` | `DEEPSEEK_API_KEY` | OpenAI-compatible |
| OpenAI | `secret-openai.bin` | `OPENAI_API_KEY` | OpenAI-compatible |
| Anthropic | `secret-anthropic.bin` | `ANTHROPIC_API_KEY` | Messages |

For DeepSeek, Meerkat also checks `~/.dsh/.credentials.yaml` as a last resort, even without an explicit import. **Clearing a key in Meerkat removes only its encrypted file.** If a model remains available, check the key source in Settings.

## Phone reading

Phone reading (手机阅读) starts a temporary local network service on your computer. Anyone who can reach it and has the link with its random token can read a static snapshot of that edition over unencrypted HTTP. The service stops after 30 minutes. Select Stop (停止) to close it sooner.

## Scheduled delivery

When enabled, webhooks and SMTP send the scheduled topic name, date and highlights (possibly including source links) or a coverage notice. A failure on one channel leaves the other channel and the saved brief intact.

- **Webhooks** use OS encryption to store the URL in the database. Settings shows only a fingerprint. Leave the field blank to keep the address, enter a replacement or clear the address to disable delivery. Plain HTTP exposes the address and summary in transit. Meerkat removes a legacy plaintext address only after verifying it can decrypt the saved copy. A migration or decryption failure pauses delivery. Unlock the OS keystore and retry.
- **SMTP** accepts one recipient email address without a display name. Direct TLS encrypts the connection from the start. Otherwise the server must support STARTTLS. Meerkat saves the encrypted password separately. Reenter it if you change the host or username or if a restored database references a different password version.

Open **Settings → Daily push → Scheduled delivery history** (设置 → 每日推送 → 定时简报交付记录). When a delivery for the current topic needs attention, **Today** also shows **View delivery history** (查看交付记录). Meerkat keeps the last 90 editions per topic and channel, excluding manual runs and test sends.

| Status | What to do |
| --- | --- |
| Pending or failed | Under Needs attention (待处理), select Send original (发送原期) or Retry (补发), respectively. Meerkat sends only the original summary to the original channel. It blocks delivery if it cannot read the destination, the channel is disabled or the destination has changed |
| Unknown | Webhook requests time out after 15 seconds and SMTP sends after 45 seconds. The message may have arrived despite a timeout or interruption. Check the destination before retrying (核对后补发) to avoid duplicates |
| Accepted | The channel acknowledged the request. Check the destination to confirm receipt |

## Account and sign-in

For email or GitHub sign-in, connect your own project in **Settings → Account → Configure Supabase** (设置 → 账号 → 配置 Supabase). Only the main process holds the session and encrypts it on disk using the OS keystore. **Signing in does not sync briefs or settings.** See [account setup and callbacks](AUTH.md).

## Where the data lives

The default data directory is `%APPDATA%\Meerkat` on Windows and `~/Library/Application Support/Meerkat` on macOS.

| Contents | Inside the data directory |
| --- | --- |
| Briefs, judgments, tracking, delivery history, settings and encrypted webhook URL | `meerkat.db` |
| Database snapshots before upgrades | `meerkat.db.backups/` |
| Model keys, SMTP password and sign-in session | Separate encrypted files |
| Logs | `logs/main-YYYY-MM-DD.log` |

Exported briefs, feedback and diagnostic files default to `Meerkat/` under Documents. Feedback and diagnostics are generated locally. Feedback includes a diagnostic summary only if you select that option. Automatic redaction recognizes a limited set of patterns. Review text, names and logs before sharing. See [feedback and redaction](FEEDBACK.md).

## Upgrades and recovery

Meerkat creates a verified backup only when an existing database needs a schema upgrade. If the backup fails, the upgrade stops. Cleanup keeps the three most recent backups. Extra files may remain if cleanup fails. Older copies may contain a plaintext webhook URL. Restore a compatible backup before downgrading. In particular, do not open an upgraded database with v0.2.1. See the [v0.2.2 release notes](releases/v0.2.2.md).

Restoring a snapshot rolls back judgments, seen markers and delivery history to that point. Quit from the tray and preserve the entire data directory first. Never combine a database with a WAL file from another copy. After restoring, check recent judgments, delivery history and settings offline to avoid resending messages. Follow the [full recovery steps](RECOVERY.md).
