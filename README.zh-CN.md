# Meerkat

[English](README.md) · **简体中文**

**每天读一份简报，关心的事有进展再提醒。**

Meerkat 是一款本地优先的中文简报工具，支持 macOS 和 Windows，无需登录。

- **快速浏览。** 博客、新闻和产品公告按主题汇总、去重，可与上期简报对比。
- **持续跟踪。** 关注一条消息，Meerkat 会从后续报道中识别进展，放在简报顶部。
- **核对依据。** 打开原文，记下判断。周回顾里可以找回当时的决定和理由。

[**下载 v0.2.2**](#下载) · [快速上手](docs/USAGE.md#生成第一份简报) · [数据与隐私](docs/DATA.md)

![今日简报的三句话速览，第一条是笔记应用开放离线编辑测试的公告和来源依据](docs/assets/v0.2.2-brief.png)

*Windows 版 v0.2.2 演示数据。三句话速览和解读需接入 AI 模型。*

## 一条消息，什么时候值得再看？

上图的简报里，一款笔记应用开始内测离线编辑。你想等它正式上线，于是选了 **「有实质进展再告诉我」**。

同一条内测公告被转载时，Meerkat 没有重复提醒。正式上线的消息出现在订阅源后，简报顶部多了一条进展，附有原文，方便你核对自己的设备是否支持。

跟踪仅依据已采集的报道，可能误报或漏报。没收到提醒？去[「跟踪」](docs/USAGE.md#跟进一件事)查看上次检查时间和抓取失败的来源。

## 下载

| Windows x64 | macOS |
| --- | --- |
| [安装版](https://github.com/husleng24/meerkat/releases/download/v0.2.2/Meerkat-0.2.2-x64.exe) · [便携版](https://github.com/husleng24/meerkat/releases/download/v0.2.2/Meerkat-0.2.2-portable.exe) | [Apple Silicon](https://github.com/husleng24/meerkat/releases/download/v0.2.2/Meerkat-0.2.2-arm64.dmg) · [Intel](https://github.com/husleng24/meerkat/releases/download/v0.2.2/Meerkat-0.2.2-x64.dmg) |

macOS 安装包已签名并经 Apple 公证。Windows 安装包未签名，SmartScreen 可能提示未知发布者，请核对[发布来源](https://github.com/husleng24/meerkat/releases/tag/v0.2.2)。

首次打开时，选择主题，查看推荐来源和[密钥提示](#模型与密钥)，点「生成第一份简报」。

## 模型与密钥

简报和个人记录保存在本机，采集新内容需要联网。

- **没有密钥**也能读标题、打开原文、跟踪进展和记录判断。
- **检测到可用密钥时**，首次生成简报就可能向模型服务商发送文章标题、摘要和链接等内容。[查看详情](docs/DATA.md#模型与密钥)

## 更多文档

[使用指南](docs/USAGE.md) · [升级与恢复](docs/DATA.md#升级与恢复) · [开发指南](docs/DEVELOPMENT.md) · [更新说明](docs/releases/v0.2.2.md) · [反馈问题](https://github.com/husleng24/meerkat/issues) · [MIT 许可证](LICENSE)

如果 Meerkat 让你少刷了几次消息，欢迎给项目一颗 Star。
