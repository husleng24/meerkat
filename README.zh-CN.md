# Meerkat

[English](README.md) · **简体中文**

**每天读一份简报，关心的事有进展再提醒。**

Meerkat 是一款本地优先的桌面应用，把你订阅的博客、新闻和产品更新整理成中文简报。你可以查原文、跟踪后续，在周回顾里找回当时的决定和理由。

[**下载 v0.2.2**](#下载) · [生成第一份简报](docs/USAGE.md#生成第一份简报) · [数据与隐私](docs/DATA.md)

![今日简报的三句话速览，第一条是笔记应用开放离线编辑测试的公告和来源依据](docs/assets/v0.2.2-brief.png)

*截图来自 Windows 桌面版 v0.2.2，使用演示数据。图中的三句话速览和解读需接入模型。*

## 下载

| Windows x64 | macOS |
| --- | --- |
| [安装版](https://github.com/husleng24/meerkat/releases/download/v0.2.2/Meerkat-0.2.2-x64.exe) · [便携版](https://github.com/husleng24/meerkat/releases/download/v0.2.2/Meerkat-0.2.2-portable.exe) | [Apple Silicon](https://github.com/husleng24/meerkat/releases/download/v0.2.2/Meerkat-0.2.2-arm64.dmg) · [Intel](https://github.com/husleng24/meerkat/releases/download/v0.2.2/Meerkat-0.2.2-x64.dmg) |

macOS 安装包已签名并经 Apple 公证。Windows 版本未签名，SmartScreen 可能提示未知发布者。请核对[发布来源](https://github.com/husleng24/meerkat/releases/tag/v0.2.2)。从 v0.2.1 升级前请看[备份与恢复](docs/DATA.md#升级与恢复)。

首次打开时，选一个方向，查看推荐来源和[密钥提示](#模型与密钥)，点「生成第一份简报」。无需登录。没有模型密钥也能读标题、打开原文、跟踪进展和记录判断。

## 下次坐飞机，能离线写笔记了吗？

周五要出差。周一早上，你从简报里看到常用的笔记应用开始测试离线编辑，目前只有受邀用户能用。

在卡片上点 **「有实质进展再告诉我」**，再点「开始跟踪」。

周二，同一条测试公告又出现了，Meerkat 没有重复提醒。周四，订阅源发布了「离线编辑正式上线」的公告。「今日简报」顶部多了一条进展，你可以直接打开原文，核对自己的设备是否支持。

一直没收到提醒？在[「跟踪」](docs/USAGE.md#跟进一件事)里可以查看上次检查时间、最近的报道和抓取失败的来源。

## 模型与密钥

Meerkat 将简报、跟踪记录和判断保存在本机。采集会联网访问所选来源。**检测到可用密钥时，首次生成就可能把候选素材的标题、摘要和链接发给模型服务商**。查看[密钥来源与发送内容](docs/DATA.md#模型与密钥)。

## 了解更多

- [使用指南](docs/USAGE.md) · 主题与订阅、定时简报、提示词、推送与导出
- [数据与隐私](docs/DATA.md) · 模型调用、本地存储、分享与迁移
- [开发指南](docs/DEVELOPMENT.md) · 源码运行、命令行、测试、打包与排障

如果 Meerkat 让你少刷几次消息，欢迎给项目一颗 Star。

[MIT 许可证](LICENSE) · [更新说明](docs/releases/v0.2.2.md) · [反馈问题](https://github.com/husleng24/meerkat/issues)
