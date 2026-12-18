# 源配置包（source pack）

> 状态：已实现（2026-11-12）。
> 目标：把「一组源 + 主题归属」变成可导出、可分享、可复用的 JSON，换机或扩展新主题时不用逐条点。

## 一、入口

源页顶部有三个动作：

- **导出当前主题**：只包含当前主题、它收录的源、所属领域；
- **导出全部**：全部源、全部主题、全部领域；
- **导入配置**：选一个 JSON 文件，先出预览，确认后才写库。

导出走系统保存对话框，默认目录 `文档/Meerkat/`，文件名 `meerkat-sources-<主题 id|all>-<日期>.json`。

手工新增、编辑和配置包共用订阅判定。YouTube 频道按频道 ID 识别，订阅地址会去掉跟踪参数、片段和末尾斜杠。无地址的内置源按本地 ID 识别。多个主题可直接勾选同一条订阅。

### 旧库有重复订阅时如何保留各主题的归属

保存前会按导入规则校验。若检测到重复，会显示冲突的两条记录及 ID，原库保持不变。

1. 同一主题勾选了两条重复记录时，先确认要保留的那条已勾选，再取消另一条的归属。
2. 各主题可分别使用「导出当前主题」。在新库依次导入后，同类型的相同订阅共用一条源记录，每个主题仍归属该订阅。名称和配置以最后导入的包为准。
3. 如果要使用「导出全部」，请先核对各主题归属并处理重复记录。若两条记录实际指向不同订阅，请先更正地址或频道。

## 二、格式

```json
{
  "format": "meerkat/source-pack",
  "version": 1,
  "exportedAt": "2026-11-12T15:36:00.000Z",
  "domains": [{ "id": "ai", "name": "AI" }],
  "topics": [
    {
      "id": "robotics",
      "name": "机器人",
      "domainId": "ai",
      "focus": "只保留机器人公司的融资、裁员与产品发布；论文只取 cs.RO",
      "sources": ["arxiv-org-api"]
    }
  ],
  "sources": [
    {
      "id": "arxiv-org-api",
      "name": "arXiv cs.RO",
      "kind": "rss",
      "url": "https://export.arxiv.org/api/query?search_query=cat:cs.RO&max_results=20",
      "tier": 2,
      "bucketHint": "research",
      "enabled": true
    }
  ]
}
```

### 故意不包含

| 字段 | 原因 |
|---|---|
| `hour` / `minute` / 排程开关 | 排程是个人习惯；导入时保留本机值，新主题用默认 08:30 |
| `failStreak` / `lastOkAt` / `avgMs` | 本机运行状态，不是配置 |
| 已读 / 收藏 / 简报 | 不属于源配置 |

### source 字段

必填：`id`、`name`、`kind`、`tier`（1–3）、`bucketHint`（见 `core/domain/types.ts` 的 `BUCKET_LABEL`）。
可选：`url`、`channelId`、`parser`、`windowHours`、`alwaysKeep`、`insecure`、`enabled`。
`kind` 支持 `rss` / `atom` / `arxiv` / `hn` / `youtube` / `github-trending` / `hfpapers` / `anthropic` / `html`。

`anthropic` 与内置源使用的 `html` 都按 Anthropic News 列表页解析，必须提供 HTTP 或 HTTPS 的 `url`。相同订阅可以用任一名称更新，导出保留导入的类型名。其他类型冲突仍拒绝导入。

### topic 字段

`id`、`name`、`domainId`、`sources`（源 id 数组）。主题引用的每个源必须出现在同一包的 `sources` 里。旧包的主题 `enabled` 字段会被忽略。
`focus` 可选，是该主题的编辑重点（最多 200 字）；只影响选题与解读，不改变简报格式，导入时随同名主题一起覆盖。

## 三、导入规则

1. **领域**：按 `id`，其次按名称匹配；存在则更新名称，不存在则新建。
2. **源**按 `id`、规范化订阅 URL 或 YouTube 频道 ID 匹配，名称仅供展示。
   - 同一源可更新名称、地址、权重等配置，保留本机健康度。未命中时新建。
   - 如果 ID 和地址命中不同源或类型冲突，导入前提示冲突。
3. **主题**：按 `id`，其次按名称匹配；
   - 命中时更新名称和领域，**源归属整组替换**为包里的列表，**保留本机排程时间和开关**。
   - 未命中：新建，排程默认 08:30。
4. **不删除**：包里没有的源/主题/领域保持不动。
5. **原子性**：整个导入在一个 SQLite 事务里，失败回滚，不会留下半套数据。

预览会列出每一项是「新增」还是「覆盖」，确认后才执行。确认时按本机最新配置重新检查。

**每条本机记录只能匹配包内一条同类记录。** 例如，本机主题 `ai` 原名为「AI 综合」，包内一条主题按 `ai` 改名，另一条按「AI 综合」匹配旧名，两条就会指向同一主题。无论包内顺序如何，预览和应用都会指出冲突的两条记录及本机 ID，整包不写入。此规则分别适用于领域、源和主题，跨类别可以共用 ID。

## 四、校验与限制

- `format` 必须是 `meerkat/source-pack`，`version` 必须是 `1`；
- 文件不超过 2 MB；源 ≤ 500、主题 ≤ 100、领域 ≤ 50；
- 包内同类 id、主题名称、规范化订阅 URL、频道 ID 不能重复。允许不同订阅同名，主题不能引用不存在的源。
- URL 必须是 `http(s)`；
- 未知字段忽略（为未来版本留余地），但版本号不匹配直接拒绝。

## 五、示例：机器人主题

当前真实导出的精简版：

```json
{
  "format": "meerkat/source-pack",
  "version": 1,
  "domains": [{ "id": "ai", "name": "AI" }],
  "topics": [
    {
      "id": "robotics",
      "name": "机器人",
      "domainId": "ai",
      "sources": [
        "arxiv-org-api",
        "therobotreport-com-feed",
        "robohub-org-feed",
        "ieee-org-feeds",
        "nvidia-com-blog",
        "ros-org-latestrss",
        "reddit-com-r"
      ]
    }
  ],
  "sources": [
    {
      "id": "arxiv-org-api",
      "name": "arXiv cs.RO",
      "kind": "rss",
      "url": "https://export.arxiv.org/api/query?search_query=cat:cs.RO&max_results=20",
      "tier": 2,
      "bucketHint": "research"
    }
  ]
}
```

把这份文件发给另一台机器，导入后源、主题、归属一次到位；排程仍是那台机器自己的 08:30。

## 六、以后扩展

- 新源类型（如 MCP / LSP / 站点专用 API）：加 `kind` 与新可选字段，`version` 升到 2，导入器保留对 v1 的读取；
- 如果要做「配置即代码」：可以让启动时读取一个固定路径的 pack 并走同一个 `applyImport`，但那是下一步，不在当前实现里。
