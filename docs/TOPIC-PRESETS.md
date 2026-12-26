# 内置主题（topic presets）

> 2026-12-26。当前包含「YouTube 博主」和「Hacker News」两个预置主题。

## 为什么是配置

预置主题以前分别在代码里写 seed（YouTube 一个文件，Hacker News 一个文件）。现在它们统一由
[`resources/topic-presets.json`](../resources/topic-presets.json) 声明，代码只保留一个通用
解析器/种入器 [`src/app/topic-presets.ts`](../src/app/topic-presets.ts)，`initStore` 启动时读取文件。

以后加一个「用户自带」的主题，只需要改这个 JSON，不需要再写 seed 模块。

## 和 source pack 的区别

- **source pack** 是用户手动导入的配置包，可能替换已有主题的源归属，适合换机/分享。
- **topic preset** 是产品内置的一次性种子：只创建缺失的源和主题，不覆盖用户已有的主题、源设置、排程。
- 两者共用同一套源校验与订阅身份规则（`parseSourceList` / `subscriptionKey`）。

## 文件格式

```json
{
  "format": "meerkat/topic-presets",
  "version": 1,
  "presets": [
    {
      "id": "hn",
      "name": "Hacker News",
      "domainId": "ai",
      "enabled": true,
      "hour": 8,
      "minute": 30,
      "editorialFocus": "只保留 Hacker News 上关于 AI 模型、Agent、开发者工具和开源项目的实质讨论；忽略招聘、Show HN 自荐和纯推广。",
      "seededKey": "topics.hnSeeded",
      "sourceIds": ["hn"],
      "sources": [
        {
          "id": "hn",
          "name": "Hacker News",
          "kind": "hn",
          "tier": 3,
          "bucketHint": "community",
          "enabled": true,
          "windowHours": 48
        }
      ]
    }
  ]
}
```

### preset 字段

| 字段 | 必填 | 说明 |
|---|---|---|
| `id` | 是 | 主题 id，≤40 字符；也是去重身份 |
| `name` | 是 | 主题名，≤30 字符；全库不能重名 |
| `domainId` | 否 | 所属领域，默认 `ai`；领域不存在时回退 `ai` 或第一个领域 |
| `enabled` | 否 | 不填为 `true` |
| `hour` / `minute` | 否 | 不填为 08:30 |
| `editorialFocus` | 否 | 编辑重点，≤200 字；只影响选题与解读 |
| `seededKey` | 否 | 一次性标记的 settings key；省略时为 `topics.presetSeeded.<id>` |
| `sourceIds` | 是 | 主题收录的源 id，非空且不重复；每一项必须在本 preset 的 `sources` 里定义 |
| `sources` | 是 | 该主题所需的源定义；字段与 source pack 的 source 相同，使用 `parseSourceList` 校验 |

当前两个 preset 的 `seededKey` 分别是 `topics.videoSeeded` 和 `topics.hnSeeded`——这两个值是
旧版专用 seed 写下的，**不要改**，否则老库会重新种一遍。以后新增的 preset 省略 `seededKey` 即可。

## 种入规则

1. 先校验**整个文件**；格式、版本、id/name/seededKey 唯一性、源定义和 `sourceIds` 引用任一不合法，
   整个文件都不写库。
2. 每个 preset 的 `seededKey` 已为 `true` → 跳过（只种一次）。
3. 主题 id 已存在，或主题名已在别处使用 → 不覆盖，写入该 preset 的 `seededKey`，以后不再尝试。
4. 领域不存在或没有任何领域 → 暂不种，也不写标记；下次启动再试。
5. 源按「订阅身份（YouTube 频道 / URL）→ id」复用已有源；只有缺失时才按 `sources` 新建。
   已有源的名称、开关、健康度等设置不覆盖。
6. 在一个事务里创建主题、挂上源、写 `seededKey`。用户之后删除主题或源，不会复活。

## 添加一个预置主题

1. 在 `resources/topic-presets.json` 的 `presets` 里加一项；给它一个唯一的 `id` 和 `name`。
2. 在 `sources` 里写全它需要的源定义（即使源也出现在 `resources/sources.json`，最稳妥的是自包含），
   `sourceIds` 按想展示的顺序列出这些源。
3. 不需要改 TS 代码、不需要加 settings key（除非要兼容旧标记）。
4. 跑 `pnpm test`；`tests/topic-presets.test.ts` 会校验文件并覆盖 seed 的幂等、同名冲突、已有源复用等行为。

## 相关文件

- 配置：[`resources/topic-presets.json`](../resources/topic-presets.json)
- 解析与种入：[`src/app/topic-presets.ts`](../src/app/topic-presets.ts)
- 启动读取：[`src/main/ipc.ts`](../src/main/ipc.ts) 的 `seedTopicPresetsFromResource`
- 测试：[`tests/topic-presets.test.ts`](../tests/topic-presets.test.ts)
