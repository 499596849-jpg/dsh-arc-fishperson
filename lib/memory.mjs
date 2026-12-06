/**
 * 共用记忆库（shared.sqlite）契约读写层。
 *
 * 库由伪人插件的 qq-sync.mjs 建表维护；本模块**只读写现有记忆**：
 * 不 ALTER、不 CREATE 任何表，写入只落在 memory_entries。
 * 只读操作用 { readOnly: true } 打开；写操作用 BEGIN IMMEDIATE 事务，
 * 异常一律 ROLLBACK，并且不把异常抛给工具层。
 *
 * 所有导出签名与返回结构见 docs/MEMORY-CONTRACT.md。
 */
import { DatabaseSync } from 'node:sqlite'
import { exists, sha256Short, scrubSecrets, formatError, clampInt } from './util.mjs'

const BUSY_TIMEOUT_MS = 3000
const TABLE = 'memory_entries'
const MAX_CONTENT_CHARS = 8000
const MAX_TITLE_CHARS = 200
const MAX_KIND_CHARS = 40
const MAX_SOURCE_CHARS = 80
const MAX_METADATA_JSON = 4000
const RECALL_CONTENT_CHARS = 500
const RECALL_LIMIT_DEFAULT = 20
const RECALL_LIMIT_MAX = 100
const DIGEST_CHARS_DEFAULT = 1800
const DIGEST_ENTRIES_DEFAULT = 18
const QQ_ORIGINS = new Set(['qq', 'qq-history'])
/** 伪人插件记忆契约（docs/MEMORY-CONTRACT.md 第 1 节）要求的列；缺列只报警告，不改表。 */
const REQUIRED_COLUMNS = [
  'id', 'kind', 'content', 'source', 'sources_json', 'video_id', 'url', 'author',
  'title', 'metadata_json', 'created_at', 'updated_at', 'origin', 'status', 'external_key',
]

const MSG_NO_PATH = '没有配置共用记忆库路径。'
const MSG_NO_DB = '共用记忆库还不存在，先启动一次伪人插件。'
const MSG_NOT_DB = '这个库不是共用记忆库（缺少 memory_entries 表）。'
const MSG_UNREADABLE = '共用记忆库无法打开（可能已损坏）。'
const MSG_WRITE_FAILED = '写入共用记忆库失败，稍后再试。'
const MSG_CONTENT_EMPTY = '内容不能为空。'
const MSG_CONTENT_TOO_LONG = '内容超过 8000 字，无法写入共用记忆库。'

function emptySchema() {
  return { columns: [], indexes: [], triggers: [] }
}

function emptyInspect(path) {
  return {
    ok: false,
    path,
    tables: [],
    schema: emptySchema(),
    entries: 0,
    byKind: [],
    byOrigin: [],
    latestUpdatedAt: null,
    qqSyncState: 0,
    warnings: [],
  }
}

/** 截断到 max 个字符（含省略号），保证输出有界。 */
function truncate(value, max) {
  const text = String(value == null ? '' : value)
  if (text.length <= max) return text
  return `${text.slice(0, Math.max(0, max - 1))}…`
}

/** 单行化 + 截断：摘要里不能出现换行，否则会把“一行一条”撑乱。 */
function inline(value, max) {
  return truncate(String(value == null ? '' : value).replace(/\s+/g, ' ').trim(), max)
}

function normalizePath(file) {
  return typeof file === 'string' ? file.trim() : ''
}

function openDb(file, readOnly) {
  const db = new DatabaseSync(file, { readOnly })
  try {
    db.exec(`PRAGMA busy_timeout=${BUSY_TIMEOUT_MS}`)
  } catch {
    // busy_timeout 在极老的 SQLite 上可能不支持；不影响主流程。
  }
  return db
}

function closeQuietly(db) {
  if (!db) return
  try {
    db.close()
  } catch {
    // 关闭失败不影响返回值。
  }
}

function tableExists(db) {
  const row = db.prepare("SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = ?").get(TABLE)
  return Boolean(row)
}

function countRows(db, sql, ...params) {
  const row = db.prepare(sql).get(...params)
  const value = Number(row && row.n)
  return Number.isFinite(value) && value > 0 ? value : 0
}

function toTimestamp(value) {
  const number = Number(value)
  return Number.isFinite(number) && number > 0 ? number : null
}

function parseJsonObject(json) {
  try {
    const parsed = JSON.parse(String(json == null ? '' : json))
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
  } catch {
    return {}
  }
}

/** LIKE 通配符转义，配合 ESCAPE '\\' 使用。 */
function escapeLike(value) {
  return String(value).replace(/[\\%_]/g, '\\$&')
}

function sanitizeKinds(kinds) {
  if (!Array.isArray(kinds)) return []
  const result = []
  for (const item of kinds) {
    const text = String(item == null ? '' : item).trim()
    if (!text) continue
    const bounded = truncate(text, MAX_KIND_CHARS)
    if (!result.includes(bounded)) result.push(bounded)
    if (result.length >= 20) break
  }
  return result
}

function rowToEntry(row) {
  const meta = parseJsonObject(row.metadata_json)
  const provenance = typeof meta.provenance === 'string'
    ? meta.provenance
    : (typeof meta.system === 'string' ? meta.system : '')
  return {
    id: Number(row.id),
    kind: truncate(row.kind, MAX_KIND_CHARS),
    title: truncate(row.title, MAX_TITLE_CHARS),
    content: truncate(row.content, RECALL_CONTENT_CHARS),
    source: truncate(row.source, MAX_SOURCE_CHARS),
    origin: truncate(row.origin, 40),
    status: truncate(row.status, 40),
    createdAt: toTimestamp(row.created_at),
    updatedAt: toTimestamp(row.updated_at),
    privacy: typeof meta.privacy === 'string' ? truncate(meta.privacy, 40) : '',
    provenance: typeof provenance === 'string' ? truncate(provenance, MAX_SOURCE_CHARS) : '',
  }
}

function selectByOrigin(db, limit) {
  return db.prepare(`SELECT origin, COUNT(*) AS n FROM ${TABLE} GROUP BY origin ORDER BY n DESC, origin ASC LIMIT ${limit}`).all()
    .map((row) => ({ origin: truncate(row.origin, 40), count: Number(row.n) || 0 }))
}

function safeQuery(run, fallback) {
  try {
    return run()
  } catch {
    return fallback
  }
}

/**
 * 只读探测共用记忆库：表结构、条目统计、最新更新时间。
 * 打不开/没有库时返回 ok:false（含中文短错误），不抛异常。
 * 表结构被改过时（缺列等）仍然 ok:true，只把问题写进 warnings。
 */
export function inspectDatabase(file) {
  const dbPath = normalizePath(file)
  const base = emptyInspect(dbPath)
  if (!dbPath) return { ...base, error: MSG_NO_PATH }
  if (!exists(dbPath)) return { ...base, error: MSG_NO_DB, warnings: ['文件不存在。'] }

  let db = null
  try {
    db = openDb(dbPath, true)
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
      .all()
      .map((row) => String(row.name))
    if (!tables.includes(TABLE)) {
      return { ...base, tables, error: MSG_NOT_DB }
    }

    const columns = db.prepare(`PRAGMA table_info(${TABLE})`).all().map((column) => String(column.name))
    const indexes = db.prepare(`PRAGMA index_list(${TABLE})`).all().map((index) => String(index.name))
    const triggers = db.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger' AND tbl_name = ? ORDER BY name")
      .all(TABLE)
      .map((row) => String(row.name))

    const entries = safeQuery(() => countRows(db, `SELECT COUNT(*) AS n FROM ${TABLE}`), 0)
    const byKind = safeQuery(() => db.prepare(`SELECT kind, COUNT(*) AS n FROM ${TABLE} GROUP BY kind ORDER BY n DESC, kind ASC LIMIT 20`)
      .all()
      .map((row) => ({ kind: truncate(row.kind, MAX_KIND_CHARS), count: Number(row.n) || 0 })), [])
    const byOrigin = safeQuery(() => selectByOrigin(db, 20), [])
    // 来源分布：伪人插件（抖音）、弧梦互通桥（dsh-bridge）、弧梦小镇（arc-town）、本插件（xinhu-persona）。
    const bySource = safeQuery(() => db.prepare(`SELECT source, COUNT(*) AS n FROM ${TABLE} GROUP BY source ORDER BY n DESC, source ASC LIMIT 20`)
      .all()
      .map((row) => ({ source: truncate(row.source, MAX_SOURCE_CHARS), count: Number(row.n) || 0 })), [])
    const latestUpdatedAt = safeQuery(() => {
      const latestRow = db.prepare(`SELECT MAX(updated_at) AS latest FROM ${TABLE}`).get()
      return toTimestamp(latestRow && latestRow.latest)
    }, null)
    const qqSyncState = tables.includes('qq_sync_state')
      ? safeQuery(() => countRows(db, 'SELECT COUNT(*) AS n FROM qq_sync_state'), 0)
      : 0

    const warnings = []
    if (entries === 0) warnings.push('共用记忆库还没有任何记忆。')
    if (!tables.includes('qq_sync_state')) warnings.push('缺少 qq_sync_state 表，QQ 同步状态未知。')
    const missingColumns = REQUIRED_COLUMNS.filter((column) => !columns.includes(column))
    if (missingColumns.length) warnings.push(`memory_entries 缺少契约列：${missingColumns.join('、')}，请先检查伪人插件版本。`)

    return {
      ok: true,
      path: dbPath,
      tables,
      schema: { columns, indexes, triggers },
      entries,
      byKind,
      byOrigin,
      bySource,
      latestUpdatedAt,
      qqSyncState,
      warnings,
    }
  } catch (error) {
    return {
      ...base,
      error: MSG_UNREADABLE,
      warnings: [`打开失败：${truncate(formatError(error), 160)}`],
    }
  } finally {
    closeQuietly(db)
  }
}

/**
 * 召回记忆：query 在 content/title/kind 上模糊匹配；空 query 取最近记录。
 * content 最多 500 字，列表最多 limit 条，total 是过滤后的总数。
 */
export function recall({ dbPath, query = '', limit = RECALL_LIMIT_DEFAULT, includeQQ = false, includePrivate = true, kinds = [] } = {}) {
  const file = normalizePath(dbPath)
  const max = clampInt(limit, 1, RECALL_LIMIT_MAX, RECALL_LIMIT_DEFAULT)
  const keyword = truncate(String(query == null ? '' : query).trim(), 200)
  const empty = { ok: false, entries: [], total: 0 }

  if (!file) return { ...empty, error: MSG_NO_PATH }
  if (!exists(file)) return { ...empty, error: MSG_NO_DB }

  let db = null
  try {
    db = openDb(file, true)
    if (!tableExists(db)) return { ...empty, error: MSG_NOT_DB }

    const clauses = []
    const params = []
    if (keyword) {
      const like = `%${escapeLike(keyword)}%`
      clauses.push("(content LIKE ? ESCAPE '\\' OR title LIKE ? ESCAPE '\\' OR kind LIKE ? ESCAPE '\\')")
      params.push(like, like, like)
    }
    if (!includeQQ) {
      clauses.push("(origin IS NULL OR origin NOT IN ('qq', 'qq-history'))")
    }
    if (!includePrivate) {
      // 隐私过滤下推 SQL，total 与结果一致；没有 privacy 字段的旧行、以及 shareable 视为可共享。
      clauses.push("(json_valid(metadata_json) = 0 OR json_extract(metadata_json, '$.privacy') IS NULL OR json_extract(metadata_json, '$.privacy') IN ('', 'shareable'))")
    }
    const allowedKinds = sanitizeKinds(kinds)
    if (allowedKinds.length) {
      clauses.push(`kind IN (${allowedKinds.map(() => '?').join(', ')})`)
      params.push(...allowedKinds)
    }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''
    const total = countRows(db, `SELECT COUNT(*) AS n FROM ${TABLE} ${where}`, ...params)
    const rows = db.prepare(
      `SELECT id, kind, title, content, source, origin, status, created_at, updated_at, metadata_json
       FROM ${TABLE} ${where}
       ORDER BY updated_at DESC, id DESC
       LIMIT ?`,
    ).all(...params, max)
    return { ok: true, entries: rows.map(rowToEntry), total }
  } catch (error) {
    return { ...empty, error: MSG_UNREADABLE }
  } finally {
    closeQuietly(db)
  }
}

/**
 * 写入一条记忆。
 * - 内容先 scrubSecrets 再落库；external_key 相同视为重复，不重复写。
 * - origin 由 privacy 推导：shareable -> video（伪人 recall 能看到），否则 qq。
 * - 只写 memory_entries，不碰其它表。
 */
export function remember({
  dbPath,
  content,
  kind = 'persona-note',
  title = '',
  source = 'xinhu-persona',
  privacy = 'shareable',
  externalKey = '',
  metadata = {},
} = {}) {
  const file = normalizePath(dbPath)
  if (!file) return { ok: false, error: MSG_NO_PATH }
  if (!exists(file)) return { ok: false, error: MSG_NO_DB }

  const text = scrubSecrets(String(content == null ? '' : content)).trim()
  if (!text) return { ok: false, error: MSG_CONTENT_EMPTY }
  if (text.length > MAX_CONTENT_CHARS) return { ok: false, error: MSG_CONTENT_TOO_LONG }

  const kindText = truncate(String(kind == null ? '' : kind).trim(), MAX_KIND_CHARS) || 'persona-note'
  const titleText = truncate(String(title == null ? '' : title).trim(), MAX_TITLE_CHARS)
  const sourceText = truncate(String(source == null ? '' : source).trim(), MAX_SOURCE_CHARS) || 'xinhu-persona'
  const privacyText = truncate(String(privacy == null ? '' : privacy).trim(), 40) || 'shareable'
  // owner-private 只给主人本地看，仍写 video 以便本机 recall；qq-private 及其它非共享级别写 qq，默认隐藏。
  const origin = privacyText === 'shareable' || privacyText === 'owner-private' ? 'video' : 'qq'

  const extra = metadata && typeof metadata === 'object' && !Array.isArray(metadata) ? metadata : {}
  // 受控字段放在展开之后，防止 metadata 覆盖 privacy/provenance；同时丢弃原型相关键。
  const safeExtra = {}
  for (const [key, value] of Object.entries(extra)) {
    if (['__proto__', 'constructor', 'prototype', 'schema', 'system', 'privacy', 'provenance'].includes(key)) continue
    safeExtra[key] = value
  }
  let metadataJson
  try {
    metadataJson = JSON.stringify({
      ...safeExtra,
      schema: 1,
      system: sourceText,
      privacy: privacyText,
      provenance: 'xinhu-persona',
    })
  } catch {
    metadataJson = JSON.stringify({ schema: 1, system: sourceText, privacy: privacyText, provenance: 'xinhu-persona' })
  }
  if (metadataJson.length > MAX_METADATA_JSON) {
    // 元数据只做辅助，超长时降级为基础字段，保证落库的是合法 JSON。
    metadataJson = JSON.stringify({ schema: 1, system: sourceText, privacy: privacyText, provenance: 'xinhu-persona', metadataOmitted: true })
  }

  const key = truncate(String(externalKey == null ? '' : externalKey).trim(), MAX_TITLE_CHARS)
    || `xinhu-persona:${sha256Short(`${kindText}\n${text}`)}`
  const sourcesJson = JSON.stringify([sourceText])

  let db = null
  try {
    db = openDb(file, false)
    if (!tableExists(db)) return { ok: false, error: MSG_NOT_DB }

    db.exec('BEGIN IMMEDIATE')
    try {
      const existing = db.prepare(`SELECT id FROM ${TABLE} WHERE external_key = ? LIMIT 1`).get(key)
      if (existing) {
        db.exec('ROLLBACK')
        return { ok: true, id: Number(existing.id), duplicate: true }
      }
      const now = Date.now()
      const result = db.prepare(
        `INSERT INTO ${TABLE}
           (kind, content, source, sources_json, title, metadata_json, created_at, updated_at, origin, status, external_key)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(kindText, text, sourceText, sourcesJson, titleText, metadataJson, now, now, origin, 'recorded-note', key)
      db.exec('COMMIT')
      return { ok: true, id: Number(result.lastInsertRowid), duplicate: false }
    } catch (error) {
      try {
        db.exec('ROLLBACK')
      } catch {
        // 事务已经结束（例如 COMMIT 时出错），忽略回滚失败。
      }
      // 唯一索引竞争：另一个进程刚写入了同一个 external_key。
      try {
        const existing = db.prepare(`SELECT id FROM ${TABLE} WHERE external_key = ? LIMIT 1`).get(key)
        if (existing) return { ok: true, id: Number(existing.id), duplicate: true }
      } catch {
        // 回查失败按写入失败处理。
      }
      return { ok: false, error: MSG_WRITE_FAILED }
    }
  } catch (error) {
    return { ok: false, error: MSG_UNREADABLE }
  } finally {
    closeQuietly(db)
  }
}

/**
 * 给提示词用的紧凑记忆摘要：排除视频/小镇扮演；默认排除 QQ 来源。
 * 每行一条，总长 ≤ maxChars，条数 ≤ maxEntries，前 60 字相同的重复条目只留最新一条。
 */
export function digest({ dbPath, maxChars = DIGEST_CHARS_DEFAULT, maxEntries = DIGEST_ENTRIES_DEFAULT, includeQQ = false, includePrivate = false } = {}) {
  const file = normalizePath(dbPath)
  const charLimit = clampInt(maxChars, 20, 8000, DIGEST_CHARS_DEFAULT)
  const entryLimit = clampInt(maxEntries, 1, 100, DIGEST_ENTRIES_DEFAULT)
  const empty = { ok: false, text: '', entries: 0 }

  if (!file) return { ...empty, error: MSG_NO_PATH }
  if (!exists(file)) return { ...empty, error: MSG_NO_DB }

  let db = null
  try {
    db = openDb(file, true)
    if (!tableExists(db)) return { ...empty, error: MSG_NOT_DB }

    // 多取一些候选，给“前 60 字去重 + 条数上限”留余量；扫描量始终有界。
    const scanLimit = Math.min(600, Math.max(entryLimit * 8, 60))
    const rows = db.prepare(
      `SELECT kind, content, origin, metadata_json FROM ${TABLE}
       WHERE kind NOT LIKE 'video%' AND kind NOT LIKE 'town-%'
       ORDER BY updated_at DESC, id DESC
       LIMIT ?`,
    ).all(scanLimit)

    const seen = new Set()
    const lines = []
    for (const row of rows) {
      const kind = truncate(row.kind, MAX_KIND_CHARS)
      const origin = truncate(row.origin, 40)
      if (!includeQQ && QQ_ORIGINS.has(origin)) continue
      if (!includeQQ && kind.startsWith('qq-')) continue
      if (!includePrivate) {
        const privacy = truncate(parseJsonObject(row.metadata_json).privacy, 40)
        // 只共享明确标为 shareable（或旧数据没有 privacy）的条目；未知级别不共享。
        if (privacy && privacy !== 'shareable') continue
      }
      if (kind.startsWith('video') || kind.startsWith('town-')) continue
      const content = inline(row.content, 160)
      if (!content) continue
      const dedupeKey = content.slice(0, 60)
      if (seen.has(dedupeKey)) continue
      seen.add(dedupeKey)
      lines.push(`- [${kind}] ${content}`)
      if (lines.length >= entryLimit) break
    }

    let text = ''
    let included = 0
    let truncated = false
    for (const line of lines) {
      const candidate = text ? `${text}\n${line}` : line
      if (candidate.length > charLimit) {
        truncated = true
        break
      }
      text = candidate
      included += 1
    }
    if (truncated) {
      if (!text) {
        text = truncate(lines[0], charLimit)
        included = 1
      } else if (text.length + 2 <= charLimit) {
        text += '\n…'
      } else {
        text = `${text.slice(0, Math.max(0, charLimit - 1))}…`
      }
    }
    return { ok: true, text, entries: included }
  } catch (error) {
    return { ...empty, error: MSG_UNREADABLE }
  } finally {
    closeQuietly(db)
  }
}

/** 记一条日记：kind 固定 persona-diary，标题缺省用日期。 */
export function rememberDiary({ dbPath, content, title = '', date = '', source = 'xinhu-persona' } = {}) {
  const day = truncate(String(date == null ? '' : date).trim(), 20)
  const diaryTitle = truncate(String(title == null ? '' : title).trim(), MAX_TITLE_CHARS) || `${day || '今天'} 日记`
  return remember({ dbPath, content, kind: 'persona-diary', title: diaryTitle, source, privacy: 'shareable' })
}

/** 看门狗用的紧凑健康摘要（不返回完整 schema，避免把结构塞进状态输出）。 */
export function memoryHealth({ dbPath } = {}) {
  const info = inspectDatabase(dbPath)
  const health = {
    ok: Boolean(info.ok),
    path: info.path,
    entries: Number(info.entries) || 0,
    latestUpdatedAt: info.latestUpdatedAt || null,
    byKind: Array.isArray(info.byKind) ? info.byKind.slice(0, 8) : [],
    bySource: Array.isArray(info.bySource) ? info.bySource.slice(0, 8) : [],
    qqSyncState: Number(info.qqSyncState) || 0,
  }
  if (!info.ok) health.error = info.error || MSG_UNREADABLE
  return health
}
