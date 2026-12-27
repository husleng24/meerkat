# 发布与安装验证

[发布工作流](../.github/workflows/release.yml)在 macOS 和 Windows 运行。合并请求只做工程检查。手动运行可以验证出包，推送 `v*` 标签还会生成 GitHub Release 草稿。正式公开仍需单独决定，草稿不能证明用户已经能安装。

## 提交与候选版本

1. 在 `package.json` 设置版本，准备同名的 `docs/releases/v<版本>.md`。标签和应用版本不一致、缺说明或任一平台检查失败都不能生成草稿。
2. 使用 Node 24 与 `package.json` 指定的 pnpm。运行下列命令。自检使用临时用户目录，防止覆盖个人报告。有条件时按下节另外核对安装包。
3. 经授权后再创建、推送标签。等待两个构建任务通过，核对四个文件的名称、签名、发布说明与验收记录。工作流会给 `v0.3.0-rc.1` 等预发布版本的草稿加上 `--prerelease`。公开候选版前请确认仍勾选“预发布”，以免进入稳定版更新渠道。
4. 在[验收记录](VERIFICATION-RESULT.md)分平台记录结果。存在未解决的 P0 或关键安装、升级、恢复路径缺证据时，暂缓该平台分发。草稿包含四个文件，公开前逐一核对实际允许分发的范围。

```sh
pnpm install --frozen-lockfile
pnpm test
pnpm typecheck
pnpm build
HOME="$(mktemp -d)" pnpm verify:node
git diff --check
git status --short
```

CI 安装依赖时跳过开发版 Electron 二进制下载。Vitest 阻止未替换的 Electron 宿主导入，普通 Node 中的成稿与跟踪只执行本地用例。桌面打包仍需 Electron 发行文件和对应平台的 SQLite 原生模块。

`pnpm verify:sqlite` 在本地生成 `scripts/verify-result.json`。核对本次命令的退出码和报告时间，报告不入库。安装包从 `brand/` 只复制顶层的 `icon-meerkat-*.png`，设计稿和历史素材留在仓库。新增运行时资源时，同步核对 [打包配置](../electron-builder.yml) 和 [打包范围检查](../scripts/experimental/verify-default.cjs)。

## 产物如何验证

| 平台 | 待检查文件 | CI 实际执行 |
| --- | --- | --- |
| macOS arm64 | `Meerkat-<版本>-arm64.dmg` | 只读挂载，核对签名和公证，直接启动镜像内的应用并验证架构 |
| macOS x64 | `Meerkat-<版本>-x64.dmg` | 同上。Apple Silicon 上运行 x64 需要可用的 Rosetta，另需 Intel 真机验收 |
| Windows x64 安装版 | `Meerkat-<版本>-x64.exe` | 检查 Authenticode，静默安装到临时目录，启动安装后的应用 |
| Windows x64 便携版 | `Meerkat-<版本>-portable.exe` | 检查 Authenticode，启动实际便携程序并确认子进程回执 |

`pnpm verify:packaged <路径> <目标架构>` 使用实际打包的可执行文件，通过 `--verify-packaged` 进入隔离检查。路径可以是 macOS 的 `.app`、Windows 的安装目录、解包目录或便携 `.exe`。不传路径时默认 `release/win-unpacked`。不传架构时默认当前 Node 的架构。

检查使用独立临时目录，不注册登录协议、不开启定时任务、不访问个人数据库。它核对主进程、预加载、渲染入口、主题预设、信源、提示词和图标，加载包内的 SQLite 模块，在内存中写入中文并用 FTS5 trigram 查询子串。应用必须在 90 秒内正常退出，且本轮回执中的平台、架构、应用版本、Electron 版本全部吻合。缺失回执即失败。测试使用的 `--layout-only` 只验证模拟目录，不能作为发版证据。

```sh
pnpm verify:packaged release/mac-arm64/Meerkat.app arm64
pnpm verify:packaged release/mac/Meerkat.app x64
pnpm verify:packaged release/win-unpacked x64
```

这些命令验证运行时、文件与原生模块。还需用隔离账号或测试设备，分别演练全新安装、从 v0.2.1 升级、首启、关窗驻留、休眠补跑、通知可见与点击唤起、历史检索、离线降级、[恢复副本](RECOVERY.md)。便携版不注册开机自启。通知接口返回支持或调用成功，均不足以证明用户看到了通知。

## 签名与公证

[macOS 发布脚本](../scripts/package-mac.sh)要求五项机密齐全。私钥和密码只能通过受保护的构建环境传入。不得写入仓库、命令历史或日志。

| GitHub Secret | 内容 |
| --- | --- |
| `MAC_CSC_LINK` | 只含 Developer ID Application 的 p12，单行 Base64 |
| `MAC_CSC_KEY_PASSWORD` | p12 密码 |
| `APPLE_API_KEY_P8` | App Store Connect API 私钥，单行 Base64 |
| `APPLE_API_KEY_ID` | 私钥标识 |
| `APPLE_API_ISSUER` | 签发方标识 |

工作流将前两项映射到 `CSC_LINK` 和 `CSC_KEY_PASSWORD`。缺一项就停止。electron-builder 负责签名、公证应用，脚本再分别公证磁盘镜像，检查镜像和应用的公证票据、Developer ID 身份及系统评估。任何一步失败都不上传该批 macOS 产物。Windows 当前不提供签名机密。CI 标注未签名状态，签名存在但无效时检查失败。未签名的 Windows 包仍需单独评估分发风险。

## 本地开发验证

开发机没有签名材料时可用临时签名验证解包布局，不能据此判定普通用户从访达启动和通过 Gatekeeper。原生依赖可能在打包时为 Electron 重新编译，建议在独立工作目录执行，避免和 Node 测试相互影响。

```sh
pnpm build
pnpm exec electron-builder --mac --dir --arm64 --publish never -c.mac.identity=-
pnpm verify:packaged release/mac-arm64/Meerkat.app arm64
```

`pnpm verify:electron` 使用 `node_modules/electron/dist` 内的开发运行时。也可将 `ELECTRON_OVERRIDE_DIST_PATH` 指向同一布局的本地发行目录，macOS 对应包含 `Electron.app` 的父目录。缺少开发版或 `default_app.asar` 时命令直接失败。成品验证无需该开发运行时。

## 更新提示

更新检查匿名访问 `https://api.github.com/repos/husleng24/meerkat/releases/latest`。仓库与 Release 需公开。草稿、预发布和匿名访问失败均不会触发新版本提示。后台成功检查后 24 小时内不重复，失败后约一小时重试。应用按平台匹配安装包，由用户手动安装。
