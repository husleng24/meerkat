# Developing Meerkat

[Back to Meerkat](../README.md) · [简体中文](DEVELOPMENT.md) · [User guide](USAGE.en.md) · [Data, models and sharing](DATA.en.md)

## Run from source

Use Node.js 24 on Windows or macOS with the pnpm version pinned in [package.json](../package.json) (11.1.2). Run all commands from the repository root.

```sh
pnpm install --frozen-lockfile
pnpm dev
```

`pnpm dev` starts the desktop app with hot reload and the default user profile. If an instance is already running, it may bring that window to the front. To test onboarding, migrations or scheduling with a separate profile, use these commands in PowerShell or Bash.

```sh
pnpm build
pnpm exec electron . --user-data-dir="$PWD/.verify-data"
```

An empty directory starts onboarding. Launching again with the same directory keeps your test data. This changes only Electron’s user data path. The app can still read credentials from the environment and your home directory.

## Read briefs from the terminal

[`pnpm brief`](../scripts/brief.ts) opens the desktop database read-only by default. It works without Electron and never runs migrations. The `export` command writes a Markdown file to disk.

```sh
pnpm brief list --topic ai --json
pnpm brief show --topic ai
pnpm brief export --topic ai --date 2026-11-16 --out ./brief.md
pnpm brief search "LangChain" --limit 10
```

- Replace `ai` and the example date with a topic ID or unique name and an edition date from your database. The default topic is the first one. Both `show` and `export` default to its latest edition.
- `search` looks across collected items in the entire database. Both `list` and `search` support `--json` and `--limit` and return up to 20 results by default.
- Pass `--db <file>` to read another database. For older schemas, review the [backup and recovery steps](RECOVERY.md) before opening the database in the newer app to migrate it.

## Test collection, composition and scheduling

**Collection and composition both write to the database.** `run-once` fetches live sources into `data/meerkat.db` in the repository. `compose-once` checks `DEEPSEEK_API_KEY` and then `~/.dsh/.credentials.yaml`. If it finds a key, it sends material to DeepSeek. Otherwise it aggregates items locally.

```sh
pnpm run-once
pnpm compose-once --topic ai
pnpm brief list --db data/meerkat.db --topic ai
pnpm brief show --db data/meerkat.db --topic ai
```

`compose-once` uses the desktop rewrite flow to save a brief and its citations to the test database. It skips collection, notifications and watch updates. Use `--db` to select an existing test database and `--out-dir` to override the default export directory `out/`. If the draft is rejected or the existing edition is retained, the command exits with code 1 and exports no new file.

**To test scheduling**, complete onboarding in the separate profile above and keep the app running. In another terminal, replace `ai` with a topic ID from that profile. Specify the test database explicitly. Without `--db`, the script uses `MEERKAT_DB` or the default desktop database.

```sh
pnpm prep-schedule 2 --topic ai --db .verify-data/meerkat.db
```

This enables the daily schedule, sets its time to two minutes from now and clears the last run marker. The app’s timer triggers collection. Check the logs and notifications, then restore the schedule in Settings.

## Test, build and package

Run `pnpm test` and `pnpm typecheck` before committing. Tests cover units, UI interactions, local HTTP and scripts. Type checks cover the main process, renderer and tests. For UI changes, exercise the feature and inspect screenshots. [Pull request checks](../.github/workflows/release.yml) also run `pnpm build` on Windows and macOS to generate `out/`.

| Task | Command and scope |
| --- | --- |
| Check without Electron | `pnpm verify:node` checks resources and storage using a database in the system temp directory |
| Diagnose the dev runtime | `pnpm verify:electron` checks the main process and icon decoding. `pnpm verify:sqlite` checks native SQLite and full-text search |
| Check a local build | Run `pnpm build` then `pnpm verify:app`. It inspects any existing user database read-only and tests writes in a separate temporary database |
| Package for Windows x64 | `pnpm dist:dir` builds the unpacked app. `pnpm dist` creates the NSIS installer and portable executable under `release/` |
| Check a local macOS build | After `pnpm build`, run `pnpm exec electron-builder --mac --dir --arm64 --publish never -c.mac.identity=-`. Use `--x64` for Intel |
| Check a packaged app | `pnpm verify:packaged [path] [arch]` launches the app in isolation and checks versions, resources, SQLite and Chinese FTS5 search. Defaults to `release/win-unpacked` and the host Node architecture |

`verify:node` and `verify:app` write reports under `Documents/Meerkat/`. Use the [offline replay cases](RECHECK-EVALUATION.md) to check tracking rules. Signing, installation, upgrades and notification visibility need separate platform checks. See the [release process](RELEASE.md) and [device verification records](VERIFICATION-RESULT.md).

## Troubleshooting

- **Collection or drafting seems stuck**. Check the current stage and failing sources. An ordinary [feed request](../src/adapters/http/client.ts) defaults to 25 seconds per attempt. A [model request](../src/adapters/llm/chat-http.ts) has a 180-second deadline per attempt, including reading the body. A full run can take longer because it may involve multiple requests or retries.
- **Startup fails with `bad option: --no-sandbox`**. Clear `ELECTRON_RUN_AS_NODE` in the current shell. In PowerShell run `Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue`. In Bash run `unset ELECTRON_RUN_AS_NODE`.
- **SQLite fails to load**. Run `pnpm verify:sqlite`, inspect `scripts/verify-result.json` and check the target architecture. For a native dependency mismatch in Electron, run `pnpm rebuild:native` and retest. Packaging may rebuild native dependencies, so use a separate working directory for Node tests.
- **Electron binary missing**. Local desktop development needs the Electron download. Check whether your shell inherited `ELECTRON_SKIP_BINARY_DOWNLOAD` from CI. On restricted networks, `ELECTRON_MIRROR` can point to a trusted mirror and `npm_config_disturl` can point node-gyp to a mirror for Node headers.

## Contributing

Check the [product goals](../PRODUCT.md) and [feature design](../DESIGN.md) for the behavior you plan to change. Use the [visual guidelines](VISUAL-WORLD.md) for interface work. When reproducing a reported issue, review diagnostics for personal data using the [feedback guide](FEEDBACK.md).

Read the [engineering guidelines](../AGENTS.md) and [architecture](../ARCHITECTURE.md). The `core` layer defines rules and ports, `app` coordinates use cases, adapters implement ports and `main` wires them together. Keep repository interfaces synchronous and follow the [schema migrations](../src/adapters/store-sqlite/schema.ts). The renderer calls `window.meerkat`. Validate inputs at the IPC boundary. Scripts and the desktop app share use cases.

Write code comments in English. Use Chinese for documentation, UI copy and logs unless providing a translation. Write commit messages in English with an imperative subject and a body explaining why. Enable the optional [commit hook](../.githooks/commit-msg) with `git config core.hooksPath .githooks`. It checks only the subject for non-ASCII characters. Review your diff and exclude credentials, personal data, reports and build artifacts.
