/**
 * Schema 迁移：按 PRAGMA user_version 递增执行。
 * 规则：每条迁移只增不改（不改已发布的 SQL），新需求追加新版本。
 */

export interface Migration {
  version: number
  name: string
  up: string
}

export const MIGRATIONS: Migration[] = [
  {
    version: 1,
    name: 'initial',
    up: `
      CREATE TABLE sources (
        id            TEXT PRIMARY KEY,
        name          TEXT    NOT NULL,
        kind          TEXT    NOT NULL,
        url           TEXT,
        channel_id    TEXT,
        tier          INTEGER NOT NULL,
        bucket_hint   TEXT    NOT NULL,
        window_hours  INTEGER,
        always_keep   INTEGER NOT NULL DEFAULT 0,
        insecure      INTEGER NOT NULL DEFAULT 0,
        parser        TEXT,
        enabled       INTEGER NOT NULL DEFAULT 1,
        last_ok_at    INTEGER,
        fail_streak   INTEGER NOT NULL DEFAULT 0,
        last_error    TEXT,
        avg_items     REAL,
        avg_ms        INTEGER,
        created_at    INTEGER NOT NULL,
        updated_at    INTEGER NOT NULL
      );

      CREATE TABLE items (
        id              TEXT PRIMARY KEY,
        source_id       TEXT    NOT NULL,
        title           TEXT    NOT NULL,
        url             TEXT    NOT NULL,
        author          TEXT,
        published_at    INTEGER,
        summary         TEXT    NOT NULL DEFAULT '',
        bucket          TEXT    NOT NULL,
        score           REAL    NOT NULL,
        formula_version INTEGER NOT NULL,
        points          INTEGER,
        comments        INTEGER,
        also_in         TEXT    NOT NULL DEFAULT '[]',
        fetched_at      INTEGER NOT NULL,
        FOREIGN KEY (source_id) REFERENCES sources(id) ON DELETE CASCADE
      );
      CREATE INDEX idx_items_published ON items(published_at DESC);
      CREATE INDEX idx_items_source    ON items(source_id);
      CREATE INDEX idx_items_bucket    ON items(bucket);

      CREATE TABLE briefs (
        id          TEXT PRIMARY KEY,
        date        TEXT    NOT NULL,
        topic_id    TEXT    NOT NULL DEFAULT 'default',
        markdown    TEXT    NOT NULL,
        ir_json     TEXT,
        model       TEXT    NOT NULL,
        tokens_in   INTEGER NOT NULL DEFAULT 0,
        tokens_out  INTEGER NOT NULL DEFAULT 0,
        link_check  TEXT,
        created_at  INTEGER NOT NULL
      );
      CREATE INDEX idx_briefs_date ON briefs(date DESC);

      -- 用标志位而不是互斥状态：一条可以既已读又收藏、且被写进过简报
      CREATE TABLE item_flags (
        item_id    TEXT PRIMARY KEY,
        is_read    INTEGER NOT NULL DEFAULT 0,
        is_saved   INTEGER NOT NULL DEFAULT 0,
        is_hidden  INTEGER NOT NULL DEFAULT 0,
        briefed_at INTEGER,
        noted_at   INTEGER,
        FOREIGN KEY (item_id) REFERENCES items(id) ON DELETE CASCADE
      );
      CREATE INDEX idx_flags_briefed ON item_flags(briefed_at);

      CREATE TABLE runs (
        id          TEXT PRIMARY KEY,
        started_at  INTEGER NOT NULL,
        finished_at INTEGER,
        n_sources   INTEGER NOT NULL DEFAULT 0,
        n_raw       INTEGER NOT NULL DEFAULT 0,
        n_kept      INTEGER NOT NULL DEFAULT 0,
        errors_json TEXT
      );
      CREATE INDEX idx_runs_started ON runs(started_at DESC);

      CREATE TABLE settings (
        key   TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      -- trigram 分词：中文与英文都支持子串匹配（unicode61 对中文只能整词命中）
      CREATE VIRTUAL TABLE items_fts USING fts5(
        title, summary,
        content='items', content_rowid='rowid',
        tokenize='trigram'
      );

      CREATE TRIGGER items_ai AFTER INSERT ON items BEGIN
        INSERT INTO items_fts(rowid, title, summary)
        VALUES (new.rowid, new.title, new.summary);
      END;
      CREATE TRIGGER items_ad AFTER DELETE ON items BEGIN
        INSERT INTO items_fts(items_fts, rowid, title, summary)
        VALUES ('delete', old.rowid, old.title, old.summary);
      END;
      CREATE TRIGGER items_au AFTER UPDATE ON items BEGIN
        INSERT INTO items_fts(items_fts, rowid, title, summary)
        VALUES ('delete', old.rowid, old.title, old.summary);
        INSERT INTO items_fts(rowid, title, summary)
        VALUES (new.rowid, new.title, new.summary);
      END;
    `
  },
  {
    version: 2,
    name: 'topics',
    up: `
      -- 主题：一个主题 = 一组源 + 一套排程 + 一条独立简报
      CREATE TABLE topics (
        id         TEXT PRIMARY KEY,
        name       TEXT    NOT NULL,
        enabled    INTEGER NOT NULL DEFAULT 1,
        hour       INTEGER NOT NULL DEFAULT 8,
        minute     INTEGER NOT NULL DEFAULT 30,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      -- 源是全局的（健康度按源算），归属按主题算：一个源可以同时在多个主题里
      CREATE TABLE topic_sources (
        topic_id  TEXT NOT NULL,
        source_id TEXT NOT NULL,
        PRIMARY KEY (topic_id, source_id),
        FOREIGN KEY (topic_id) REFERENCES topics(id) ON DELETE CASCADE,
        FOREIGN KEY (source_id) REFERENCES sources(id) ON DELETE CASCADE
      );

      -- 「这条推送过」必须按主题记：A 主题推过的内容，B 主题还得能推
      CREATE TABLE brief_items (
        topic_id   TEXT    NOT NULL,
        item_id    TEXT    NOT NULL,
        briefed_at INTEGER NOT NULL,
        PRIMARY KEY (topic_id, item_id),
        FOREIGN KEY (topic_id) REFERENCES topics(id) ON DELETE CASCADE,
        FOREIGN KEY (item_id) REFERENCES items(id) ON DELETE CASCADE
      );
      CREATE INDEX idx_brief_items_time ON brief_items(briefed_at);

      -- 回填：既有数据全部归到「AI 综合」，用户升级后看到的仍是同一条简报
      INSERT INTO topics (id, name, enabled, hour, minute, created_at, updated_at)
      VALUES ('ai', 'AI 综合', 1, 8, 30,
              CAST(strftime('%s','now') AS INTEGER) * 1000,
              CAST(strftime('%s','now') AS INTEGER) * 1000);

      INSERT INTO topic_sources (topic_id, source_id) SELECT 'ai', id FROM sources;
      UPDATE briefs SET topic_id = 'ai' WHERE topic_id = 'default';

      INSERT INTO brief_items (topic_id, item_id, briefed_at)
      SELECT 'ai', item_id, briefed_at FROM item_flags WHERE briefed_at IS NOT NULL;
    `
  },
  {
    version: 3,
    name: 'chat',
    up: `
      -- 对话线程：每个主题每天一段（P0 的简化），标题取第一条消息前 16 字
      CREATE TABLE chat_threads (
        id         TEXT PRIMARY KEY,
        title      TEXT    NOT NULL,
        topic_id   TEXT    NOT NULL,
        brief_date TEXT,
        model      TEXT    NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        archived   INTEGER NOT NULL DEFAULT 0,
        FOREIGN KEY (topic_id) REFERENCES topics(id) ON DELETE CASCADE
      );
      CREATE INDEX idx_chat_threads_slot ON chat_threads(topic_id, brief_date);

      CREATE TABLE chat_messages (
        id           TEXT PRIMARY KEY,
        thread_id    TEXT NOT NULL,
        role         TEXT NOT NULL,
        content      TEXT NOT NULL,
        model        TEXT,
        tokens_in    INTEGER,
        tokens_out   INTEGER,
        -- 只存引用（简报日期、条目 id），不存上下文正文
        context_json TEXT,
        created_at   INTEGER NOT NULL,
        FOREIGN KEY (thread_id) REFERENCES chat_threads(id) ON DELETE CASCADE
      );
      CREATE INDEX idx_chat_messages_thread ON chat_messages(thread_id, created_at);
    `
  },
  {
    version: 4,
    name: 'domains',
    up: `
      -- 领域：主题的分组
      CREATE TABLE domains (
        id         TEXT PRIMARY KEY,
        name       TEXT    NOT NULL,
        created_at INTEGER NOT NULL
      );
      INSERT INTO domains (id, name, created_at)
      VALUES ('ai', 'AI', CAST(strftime('%s','now') AS INTEGER) * 1000);

      -- 回填：已有主题全部归入默认领域，升级后仍能看到原来的主题
      ALTER TABLE topics ADD COLUMN domain_id TEXT NOT NULL DEFAULT 'ai';
      CREATE INDEX idx_topics_domain ON topics(domain_id);
    `
  },
  {
    version: 5,
    name: 'domain_briefs',
    up: `
      -- 领域汇总（v6 已移除，仅保留历史迁移）
      CREATE TABLE domain_briefs (
        id         TEXT PRIMARY KEY,
        domain_id  TEXT NOT NULL,
        date       TEXT NOT NULL,
        markdown   TEXT NOT NULL,
        model      TEXT NOT NULL,
        tokens_in  INTEGER NOT NULL DEFAULT 0,
        tokens_out INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        FOREIGN KEY (domain_id) REFERENCES domains(id) ON DELETE CASCADE
      );
      CREATE INDEX idx_domain_briefs ON domain_briefs(domain_id, date DESC);
    `
  },
  {
    version: 6,
    name: 'drop_domain_briefs',
    up: `
      -- 领域汇总已移除：每个主题的简报就是最终产物，不再有第二层汇总。
      -- 旧库升级时丢掉这张表；简报正文与主题数据不受影响。
      DROP TABLE IF EXISTS domain_briefs;
    `
  },
  {
    version: 7,
    name: 'topic_editorial_focus',
    up: `
      -- 每个主题自己的编辑重点：只影响选题与解读，不改变简报格式。
      ALTER TABLE topics ADD COLUMN editorial_focus TEXT;
    `
  },
  {
    version: 8,
    name: 'chat_item_threads',
    up: `
      -- 条目评论串：scope='item' 时 item_id 指向这条新闻；brief 仍是原来的每日对话
      ALTER TABLE chat_threads ADD COLUMN scope TEXT NOT NULL DEFAULT 'brief';
      ALTER TABLE chat_threads ADD COLUMN item_id TEXT;
      CREATE INDEX idx_chat_threads_item ON chat_threads(topic_id, item_id) WHERE item_id IS NOT NULL;
    `
  },
  {
    version: 9,
    name: 'stories',
    up: `
      -- 用户让 agent 持续跟踪的事件。一条评论可创建一个 story。
      CREATE TABLE stories (
        id           TEXT PRIMARY KEY,
        title        TEXT    NOT NULL,
        query        TEXT    NOT NULL,
        aliases_json TEXT    NOT NULL,
        topic_id     TEXT    NOT NULL,
        item_id      TEXT,
        thread_id    TEXT,
        status       TEXT    NOT NULL DEFAULT 'active', -- active | paused | archived
        miss_count   INTEGER NOT NULL DEFAULT 0,
        last_match_at INTEGER,
        last_prompt_at INTEGER,
        created_at   INTEGER NOT NULL,
        updated_at   INTEGER NOT NULL,
        FOREIGN KEY (topic_id) REFERENCES topics(id) ON DELETE CASCADE
      );
      CREATE INDEX idx_stories_status ON stories(status);

      CREATE TABLE story_items (
        story_id TEXT    NOT NULL,
        item_id  TEXT    NOT NULL,
        added_at INTEGER NOT NULL,
        PRIMARY KEY (story_id, item_id),
        FOREIGN KEY (story_id) REFERENCES stories(id) ON DELETE CASCADE,
        FOREIGN KEY (item_id)  REFERENCES items(id)   ON DELETE CASCADE
      );
    `
  },
  {
    version: 10,
    name: 'video_reports',
    up: `
      -- 用户指定 YouTube 博主；报告按视频缓存，避免重复烧模型。
      CREATE TABLE video_creators (
        id         TEXT PRIMARY KEY,
        channel_id TEXT NOT NULL UNIQUE,
        name       TEXT NOT NULL,
        handle     TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE video_reports (
        id           TEXT PRIMARY KEY,
        creator_id   TEXT NOT NULL,
        video_id     TEXT NOT NULL UNIQUE,
        title        TEXT NOT NULL,
        url          TEXT NOT NULL,
        published_at INTEGER,
        duration_sec INTEGER,
        language     TEXT,
        transcript_md TEXT NOT NULL,
        summary_md    TEXT NOT NULL,
        model        TEXT NOT NULL,
        created_at   INTEGER NOT NULL,
        updated_at   INTEGER NOT NULL,
        FOREIGN KEY (creator_id) REFERENCES video_creators(id) ON DELETE CASCADE
      );
      CREATE INDEX idx_video_reports_creator ON video_reports(creator_id, published_at DESC);
    `
  },
  {
    version: 11,
    name: 'decision_notes',
    up: `
      -- 用户对某条内容的判断。周回顾靠它把「看过」变成「判断过」。
      CREATE TABLE decision_notes (
        item_id    TEXT PRIMARY KEY,
        note       TEXT NOT NULL,
        verify_at  INTEGER,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        FOREIGN KEY (item_id) REFERENCES items(id) ON DELETE CASCADE
      );
      CREATE INDEX idx_decision_notes_updated ON decision_notes(updated_at DESC);
    `
  },
  {
    version: 12,
    name: 'entity_memory',
    up: `
      -- 公司/人物/事件实体；item_entities 是「这条内容提到了谁」的倒排。
      CREATE TABLE entities (
        id           TEXT PRIMARY KEY,
        name         TEXT NOT NULL,
        kind         TEXT NOT NULL,
        aliases_json TEXT NOT NULL,
        created_at   INTEGER NOT NULL,
        updated_at   INTEGER NOT NULL
      );
      CREATE TABLE item_entities (
        entity_id TEXT NOT NULL,
        item_id   TEXT NOT NULL,
        PRIMARY KEY (entity_id, item_id),
        FOREIGN KEY (entity_id) REFERENCES entities(id) ON DELETE CASCADE,
        FOREIGN KEY (item_id) REFERENCES items(id) ON DELETE CASCADE
      );
      CREATE INDEX idx_item_entities_item ON item_entities(item_id);
    `
  },
  {
    version: 13,
    name: 'event_notes',
    up: `
      -- 事件页上的判断；key 由实体 + 事件类型 + 起始日期生成，不依赖模型重跑。
      CREATE TABLE event_notes (
        event_key  TEXT PRIMARY KEY,
        note       TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX idx_event_notes_updated ON event_notes(updated_at DESC);
    `
  },
  {
    version: 14,
    name: 'manual_events',
    up: `
      -- 用户手动合并/拆分出来的事件；item_ids 是覆盖自动聚类的唯一来源。
      CREATE TABLE manual_events (
        id           TEXT PRIMARY KEY,
        entity_id    TEXT NOT NULL,
        title        TEXT NOT NULL,
        event        TEXT NOT NULL,
        item_ids_json TEXT NOT NULL,
        created_at   INTEGER NOT NULL,
        updated_at   INTEGER NOT NULL
      );
      CREATE INDEX idx_manual_events_entity ON manual_events(entity_id, updated_at DESC);
    `
  },
  {
    version: 15,
    name: 'event_note_context',
    up: `
      -- 周回顾需要知道事件判断属于谁、是哪件事；旧行允许为空，按 key 兜底显示。
      ALTER TABLE event_notes ADD COLUMN entity_id TEXT;
      ALTER TABLE event_notes ADD COLUMN title TEXT;
      ALTER TABLE event_notes ADD COLUMN event_type TEXT;
      ALTER TABLE event_notes ADD COLUMN latest_at INTEGER;
      CREATE INDEX idx_event_notes_latest ON event_notes(latest_at DESC);
    `
  },
  {
    version: 16,
    name: 'event_chat_threads',
    up: `
      -- 事件评论串：与条目评论分开，但复用同一套消息/意图/跟踪链路。
      ALTER TABLE chat_threads ADD COLUMN event_key TEXT;
      CREATE INDEX idx_chat_threads_event ON chat_threads(topic_id, event_key);
    `
  },
  {
    version: 17,
    name: 'prompt_profiles',
    up: `
      -- 简报风格：内置 profile 仍放在 resources/prompts；这张表只存用户自定义版本
      CREATE TABLE prompt_profiles (
        id         TEXT PRIMARY KEY,
        name       TEXT NOT NULL,
        version    INTEGER NOT NULL,
        system_md  TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE prompt_profile_versions (
        profile_id TEXT NOT NULL,
        version    INTEGER NOT NULL,
        system_md  TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (profile_id, version),
        FOREIGN KEY (profile_id) REFERENCES prompt_profiles(id) ON DELETE CASCADE
      );
      ALTER TABLE topics ADD COLUMN prompt_profile_id TEXT;
    `
  },
  {
    version: 18,
    name: 'topic_selection_policy',
    up: `
      -- 主题级选材策略：窗口/候选数/目标条数/板块/关键词偏置
      ALTER TABLE topics ADD COLUMN selection_policy_json TEXT;
    `
  },
  {
    version: 19,
    name: 'prompt_evaluations',
    up: `
      CREATE TABLE prompt_evaluations (
        id              TEXT PRIMARY KEY,
        topic_id        TEXT NOT NULL,
        profile_id      TEXT NOT NULL,
        profile_name    TEXT NOT NULL,
        profile_version INTEGER NOT NULL,
        rating          INTEGER NOT NULL,
        notes           TEXT,
        metrics_json    TEXT NOT NULL,
        created_at      INTEGER NOT NULL
      );
      CREATE INDEX idx_prompt_evaluations_topic ON prompt_evaluations(topic_id, created_at DESC);
    `
  },
  {
    version: 20,
    name: 'tracking_and_event_identity',
    up: `
      -- 老素材以最后一次抓取时间为初始值，后续仅在内容变化时推进。
      ALTER TABLE items ADD COLUMN content_updated_at INTEGER;
      ALTER TABLE manual_events ADD COLUMN event_key TEXT;
      CREATE UNIQUE INDEX idx_manual_events_event_key ON manual_events(event_key) WHERE event_key IS NOT NULL;
      ALTER TABLE stories ADD COLUMN event_key TEXT;
      CREATE INDEX idx_items_url ON items(url);
    `
  },
  {
    version: 21,
    name: 'prompt_trial_metadata',
    up: 'ALTER TABLE prompt_evaluations ADD COLUMN trial_json TEXT;'
  },
  {
    version: 22,
    name: 'event_timeline_range',
    up: 'CREATE INDEX idx_items_timeline ON items(COALESCE(published_at, fetched_at));'
  },
  {
    version: 23,
    name: 'story_evidence_and_updates',
    up: `
      ALTER TABLE stories ADD COLUMN watch_json TEXT;
      ALTER TABLE stories ADD COLUMN coverage_warning TEXT;

      -- 旧跟踪以升级时仍可见的内容作为对比基线。
      ALTER TABLE story_items ADD COLUMN title TEXT NOT NULL DEFAULT '';
      ALTER TABLE story_items ADD COLUMN summary TEXT NOT NULL DEFAULT '';
      ALTER TABLE story_items ADD COLUMN url TEXT NOT NULL DEFAULT '';
      ALTER TABLE story_items ADD COLUMN source_name TEXT NOT NULL DEFAULT '';
      UPDATE story_items SET title = i.title, summary = i.summary, url = i.url, source_name = s.name
        FROM items i JOIN sources s ON s.id = i.source_id
        WHERE story_items.item_id = i.id;
      CREATE INDEX idx_story_items_time ON story_items(story_id, added_at);

      -- 每次进展单独保留当时的解释和证据，同一批同一条目只记录一次。
      CREATE TABLE story_updates (
        story_id TEXT NOT NULL REFERENCES stories(id) ON DELETE CASCADE,
        at INTEGER NOT NULL,
        item_id TEXT NOT NULL,
        detail_json TEXT NOT NULL,
        PRIMARY KEY (story_id, at, item_id)
      );
      CREATE INDEX idx_story_updates_time ON story_updates(at);
    `
  },
  {
    version: 24,
    name: 'observation_times_and_variants',
    up: `
      ALTER TABLE items ADD COLUMN variants_json TEXT;
      ALTER TABLE story_items ADD COLUMN published_at INTEGER;
      ALTER TABLE story_items ADD COLUMN observed_at INTEGER;
      UPDATE story_items SET observed_at = added_at;
      -- Only recover dates for snapshots that still match the article.
      UPDATE story_items SET published_at = i.published_at
        FROM items i WHERE i.id = story_items.item_id AND i.title = story_items.title
        AND i.summary = story_items.summary AND i.url = story_items.url;

      -- Preserve the existing primary key and move display time to its own column.
      DROP INDEX idx_story_updates_time;
      ALTER TABLE story_updates RENAME COLUMN at TO batch_id;
      ALTER TABLE story_updates ADD COLUMN at INTEGER NOT NULL DEFAULT 0;
      UPDATE story_updates SET at = batch_id;
      CREATE INDEX idx_story_updates_time ON story_updates(at);
    `
  },
  {
    version: 25,
    name: 'report_sources',
    up: `
      -- Store a full second snapshot only when another source reports the same item.
      ALTER TABLE items ADD COLUMN batch_id INTEGER;
      CREATE TABLE item_source_copies (
        item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
        source_id TEXT NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
        batch_id INTEGER,
        reports_json TEXT NOT NULL,
        PRIMARY KEY(item_id, source_id)
      );
      CREATE INDEX idx_copies_source ON item_source_copies(source_id);
      INSERT INTO item_source_copies (item_id, source_id, reports_json)
        SELECT i.id, s.id, json_group_array(json(v.value))
        FROM items i, json_each(i.variants_json) v JOIN sources s ON s.id = v.value->>'sourceId'
        WHERE s.id <> i.source_id GROUP BY i.id, s.id;
      UPDATE items SET variants_json = (
        SELECT json_group_array(json(value)) FROM json_each(items.variants_json)
        WHERE value->>'sourceId' = items.source_id
      ) WHERE variants_json IS NOT NULL;
      CREATE VIEW item_sources AS
        SELECT id AS item_id, source_id, batch_id, NULL AS reports_json FROM items
        UNION ALL
        SELECT item_id, source_id, batch_id, reports_json FROM item_source_copies;
      ALTER TABLE story_items ADD COLUMN source_id TEXT;
      -- An older watch may point to a variant instead of the brief's representative.
      UPDATE story_items SET source_id = COALESCE((
        SELECT c.source_id FROM item_source_copies c, json_each(c.reports_json) v
        WHERE c.item_id = story_items.item_id AND v.value->>'title' = story_items.title
          AND v.value->>'summary' = story_items.summary AND v.value->>'url' = story_items.url
      ), i.source_id)
        FROM items i WHERE i.id = story_items.item_id;
    `
  },
  {
    version: 26,
    name: 'watch_basis_and_timeline_lookup',
    up: `
      ALTER TABLE stories ADD COLUMN watch_revision INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE decision_notes ADD COLUMN revision TEXT;
      ALTER TABLE event_notes ADD COLUMN revision TEXT;
      UPDATE decision_notes SET revision = hex(randomblob(16));
      UPDATE event_notes SET revision = hex(randomblob(16));

      -- A deleted and recreated judgment is a new revision even at identical timestamps.
      CREATE VIEW story_context AS
        SELECT s.id AS story_id, s.title AS story_title, s.watch_revision,
          COALESCE(e.note, d.note) AS judgment,
          CASE WHEN json_extract(s.watch_json, '$.mode') = 'counter'
            THEN COALESCE(e.revision, d.revision) END AS judgment_revision
        FROM stories s
        LEFT JOIN event_notes e ON e.event_key = s.event_key
        LEFT JOIN decision_notes d ON s.event_key IS NULL AND d.item_id = s.item_id;

      -- Skip ordinary messages and malformed legacy contexts on timeline reads.
      ALTER TABLE chat_messages ADD COLUMN has_timeline INTEGER GENERATED ALWAYS AS (
        CASE WHEN json_valid(context_json) THEN json_type(context_json, '$.timeline.phases') = 'array' END
      ) VIRTUAL;
      CREATE INDEX idx_chat_timeline ON chat_messages(thread_id, created_at) WHERE has_timeline;
      CREATE INDEX idx_story_updates_batch ON story_updates(story_id, batch_id);
    `
  },
  {
    version: 27,
    name: 'watch_comparison_keys',
    up: `
      ALTER TABLE story_items ADD COLUMN origin_source_id TEXT;
      ALTER TABLE story_items ADD COLUMN version_key TEXT;
      UPDATE story_items SET origin_source_id = source_id, version_key = report_version(title, summary);
      CREATE INDEX idx_story_items_version ON story_items(story_id, version_key);

      ALTER TABLE story_updates ADD COLUMN version_key TEXT;
      UPDATE story_updates SET version_key = report_version(
        COALESCE(detail_json->>'$.evidence.title', ''), COALESCE(detail_json->>'$.evidence.summary', '')
      );
      CREATE INDEX idx_story_updates_version ON story_updates(story_id, version_key);
      CREATE INDEX idx_story_updates_target ON story_updates(story_id, COALESCE(detail_json->>'targetId', ''), batch_id);
    `
  },
  {
    version: 28,
    name: 'watch_event_members',
    up: `
      ALTER TABLE stories ADD COLUMN event_item_ids_json TEXT;
      -- A live cluster can already contain later reports. Preserve the previously bound members.
      UPDATE stories SET event_item_ids_json = e.item_ids_json FROM manual_events e
        WHERE stories.event_key = COALESCE(e.event_key, 'manual:' || e.id)
          AND stories.watch_json IS NOT NULL;
    `
  },
  {
    version: 29,
    name: 'independent_story_changes',
    up: `
      -- Preserve row order within a batch and the legacy one-change-per-item identity.
      CREATE TABLE story_changes (
        story_id TEXT NOT NULL REFERENCES stories(id) ON DELETE CASCADE,
        batch_id INTEGER NOT NULL,
        at INTEGER NOT NULL,
        item_id TEXT NOT NULL,
        change_key TEXT NOT NULL,
        version_key TEXT,
        detail_json TEXT NOT NULL,
        PRIMARY KEY (story_id, batch_id, change_key)
      );
      INSERT INTO story_changes (story_id, batch_id, at, item_id, change_key, version_key, detail_json)
        SELECT story_id, batch_id, at, item_id, item_id, version_key, detail_json FROM story_updates ORDER BY rowid;
      DROP TABLE story_updates;
      ALTER TABLE story_changes RENAME TO story_updates;
      CREATE INDEX idx_story_updates_time ON story_updates(at);
      CREATE INDEX idx_story_updates_batch ON story_updates(story_id, batch_id);
      CREATE INDEX idx_story_updates_version ON story_updates(story_id, version_key);
      CREATE INDEX idx_story_updates_report ON story_updates(story_id, item_id);
      CREATE INDEX idx_story_updates_target ON story_updates(story_id, COALESCE(detail_json->>'targetId', ''), batch_id);
    `
  },
  {
    version: 30,
    name: 'watch_member_sources',
    up: `
      ALTER TABLE stories RENAME COLUMN event_item_ids_json TO members_json;
      -- Only explicit manual events can supersede an archived watch's original members.
      UPDATE stories SET members_json = e.item_ids_json FROM manual_events e
        WHERE stories.status = 'archived' AND stories.watch_json IS NOT NULL
          AND stories.event_key = COALESCE(e.event_key, 'manual:' || e.id) AND e.id IS NOT e.event_key;
      -- Include copies known at subscription or at a manual edit made after the watch
      -- ended. For members with evidence, preserve even a removed original source.
      UPDATE stories SET members_json = (
        SELECT json_group_array(json_object('itemId', m.value, 'sourceIds', (
          SELECT json_group_array(source_id) FROM (
            SELECT COALESCE(si.origin_source_id, si.source_id) AS source_id
            UNION
            SELECT source_id FROM items WHERE id = m.value
              AND COALESCE(content_updated_at, fetched_at) <= COALESCE(edit.updated_at, stories.created_at)
            UNION
            SELECT c.source_id FROM item_source_copies c, json_each(c.reports_json) r
              WHERE c.item_id = m.value AND COALESCE(r.value->>'changedAt', r.value->>'fetchedAt')
                <= COALESCE(edit.updated_at, stories.created_at)
          ) WHERE source_id IS NOT NULL
        )))
        FROM json_each(CASE WHEN stories.event_key IS NULL THEN json_array(stories.item_id) ELSE members_json END) m
        LEFT JOIN story_items si ON si.story_id = stories.id AND si.item_id = m.value
        LEFT JOIN manual_events edit ON edit.event_key = stories.event_key AND edit.id <> edit.event_key
          AND stories.status = 'archived' AND si.item_id IS NULL
        WHERE m.value IS NOT NULL
      ) WHERE watch_json IS NOT NULL;
    `
  },
  {
    version: 31,
    name: 'story_comparison_states',
    up: `
      DROP INDEX idx_story_items_version;
      DROP INDEX idx_story_updates_version;
      ALTER TABLE story_items RENAME COLUMN version_key TO comparison_key;
      ALTER TABLE story_updates RENAME COLUMN version_key TO comparison_key;
      ALTER TABLE story_items ADD COLUMN state_key TEXT;
      -- Parse each old observation once, leaving non-factual material out of the index.
      UPDATE story_items SET comparison_key = story_fact_index(item_id, title, summary);
      UPDATE story_items SET state_key = comparison_key->>'stateKey',
                             comparison_key = comparison_key->>'comparisonKey';
      UPDATE story_updates SET comparison_key = story_update_index(detail_json);
      CREATE INDEX idx_story_items_state ON story_items(story_id, comparison_key, state_key, observed_at)
        WHERE comparison_key IS NOT NULL;
      CREATE INDEX idx_story_updates_scope ON story_updates(story_id, comparison_key);
    `
  },
  {
    version: 32,
    name: 'independent_story_facts',
    up: `
      CREATE TABLE story_facts (
        story_id TEXT NOT NULL REFERENCES stories(id) ON DELETE CASCADE,
        comparison_key TEXT NOT NULL,
        state_key TEXT NOT NULL,
        evidence_json TEXT NOT NULL,
        PRIMARY KEY (story_id, comparison_key, state_key)
      );
      -- Rebuild semantic keys with the current parser. Start with the earliest
      -- surviving observation so a later reprint cannot undo a withdrawal.
      WITH facts AS MATERIALIZED (
        SELECT *, story_fact_index(item_id, title, summary) AS fact FROM story_items
      )
      INSERT OR IGNORE INTO story_facts
      SELECT story_id, fact->>'comparisonKey', fact->>'stateKey',
             json_patch('{}', json_object(
               'itemId', item_id, 'sourceId', source_id, 'sourceName', source_name,
               'title', title, 'summary', summary, 'url', url,
               'publishedAt', published_at, 'observedAt', COALESCE(observed_at, added_at)
             ))
      FROM facts WHERE fact->>'stateKey' IS NOT NULL ORDER BY COALESCE(observed_at, added_at);
      DROP INDEX idx_story_items_state;
      ALTER TABLE story_items DROP COLUMN comparison_key;
      ALTER TABLE story_items DROP COLUMN state_key;
      DROP INDEX idx_story_updates_report;
      CREATE INDEX idx_story_updates_url ON story_updates(story_id, detail_json->>'$.evidence.url');
    `
  },
  {
    version: 33,
    name: 'chat_brief_revision',
    up: 'ALTER TABLE chat_threads ADD COLUMN brief_revision TEXT;'
  },
  {
    version: 34,
    name: 'watch_checks_and_pending_updates',
    up: `
      ALTER TABLE sources ADD COLUMN last_content_at INTEGER;
      ALTER TABLE sources ADD COLUMN empty_streak INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE stories ADD COLUMN check_json TEXT;
      -- Earlier warnings included unrelated topic sources. They cannot prove a watch-specific gap.
      UPDATE stories SET coverage_warning = NULL WHERE coverage_warning IS NOT NULL;
      -- Existing history has no reliable read state. Only new updates can be pending.
      ALTER TABLE story_updates ADD COLUMN pending INTEGER NOT NULL DEFAULT 0 CHECK(pending IN (0,1));
      CREATE INDEX idx_story_updates_pending ON story_updates(story_id, batch_id) WHERE pending = 1;
    `
  },
  {
    version: 35,
    name: 'product_release_watches',
    up: `
      ALTER TABLE stories ADD COLUMN product_id TEXT
        CHECK (product_id IS NULL OR (item_id IS NULL AND event_key IS NULL));
      CREATE UNIQUE INDEX idx_stories_current_product ON stories(topic_id, product_id)
        WHERE product_id IS NOT NULL AND status <> 'archived';

      -- Coverage belongs to the official repository. Read state remains per watch in story_updates.
      CREATE TABLE release_scans (
        product_id TEXT PRIMARY KEY,
        batch_id INTEGER NOT NULL,
        observed_at INTEGER NOT NULL,
        status_json TEXT NOT NULL
      );
      CREATE TABLE release_observations (
        id INTEGER PRIMARY KEY,
        product_id TEXT NOT NULL REFERENCES release_scans(product_id),
        record_json TEXT NOT NULL,
        release_id TEXT GENERATED ALWAYS AS (record_json->>'releaseId') VIRTUAL NOT NULL,
        observed_at INTEGER NOT NULL,
        last_observed_at INTEGER NOT NULL
      );
      CREATE INDEX idx_release_observations_record ON release_observations(product_id, release_id);
    `
  },
  {
    version: 36,
    name: 'scheduled_delivery_receipts',
    up: `
      CREATE TABLE deliveries (
        id TEXT PRIMARY KEY,
        topicId TEXT NOT NULL REFERENCES topics(id) ON DELETE CASCADE,
        topicName TEXT NOT NULL, date TEXT NOT NULL, revision TEXT NOT NULL,
        channel TEXT NOT NULL CHECK (channel IN ('push', 'email')),
        createdAt INTEGER NOT NULL, updatedAt INTEGER NOT NULL, attempt INTEGER NOT NULL,
        state TEXT NOT NULL CHECK (state IN ('pending','sending','accepted','failed','unknown','skipped')),
        reason TEXT NOT NULL, destinationHash TEXT NOT NULL, subject TEXT NOT NULL, text TEXT NOT NULL
      );
      CREATE INDEX idx_deliveries_topic_channel ON deliveries(topicId,channel);
    `
  },
  {
    version: 37,
    name: 'product_recheck_preferences_and_actions',
    up: `
      CREATE TABLE product_preferences (
        story_id TEXT PRIMARY KEY REFERENCES stories(id) ON DELETE CASCADE,
        preferences TEXT NOT NULL
      );
      CREATE TABLE product_actions (
        story_id TEXT NOT NULL REFERENCES stories(id) ON DELETE CASCADE,
        at INTEGER NOT NULL,
        snapshot TEXT NOT NULL
      );
      CREATE INDEX idx_product_actions_story ON product_actions(story_id);
      CREATE INDEX idx_product_actions_at ON product_actions(at);
    `
  },
  {
    version: 38,
    name: 'product_check_history',
    up: `
      ALTER TABLE release_scans ADD COLUMN observed_ids TEXT;
      ALTER TABLE stories ADD COLUMN product_event_seq INTEGER NOT NULL DEFAULT 0;
      CREATE TABLE product_check_events (
        story_id TEXT NOT NULL REFERENCES stories(id) ON DELETE CASCADE,
        seq INTEGER NOT NULL,
        at INTEGER NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('active','paused','archived')),
        batch_id INTEGER,
        snapshot TEXT,
        delivery TEXT CHECK (delivery IN ('inApp','system','failed')),
        PRIMARY KEY(story_id, seq),
        UNIQUE(story_id, batch_id),
        CHECK ((batch_id IS NULL) = (snapshot IS NULL))
      );
      -- A lost tail must leave a gap even after the next event. Keep the counter on the parent.
      CREATE TRIGGER product_check_limit AFTER INSERT ON product_check_events BEGIN
        UPDATE stories SET product_event_seq=NEW.seq WHERE id=NEW.story_id;
        DELETE FROM product_check_events WHERE story_id=NEW.story_id AND seq <= NEW.seq-128;
      END;
      -- A migration witnesses only today's state. Never backfill a legacy watch.
      INSERT INTO product_check_events(story_id,seq,at,status)
        SELECT id,1,MAX(created_at,CAST(unixepoch('subsec')*1000 AS INTEGER)),status
        FROM stories WHERE product_id IS NOT NULL;
      CREATE TRIGGER product_check_started AFTER INSERT ON stories
        WHEN NEW.product_id IS NOT NULL BEGIN
        INSERT INTO product_check_events(story_id,seq,at,status)
          VALUES(NEW.id,1,NEW.created_at,NEW.status);
      END;
      CREATE TRIGGER product_check_status AFTER UPDATE OF status ON stories
        WHEN NEW.product_id IS NOT NULL AND NEW.status <> OLD.status BEGIN
        INSERT INTO product_check_events(story_id,seq,at,status)
          VALUES(NEW.id,NEW.product_event_seq+1,NEW.updated_at,NEW.status);
      END;
    `
  }
]

export const LATEST_VERSION = MIGRATIONS.reduce((m, x) => Math.max(m, x.version), 0)
