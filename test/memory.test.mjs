/**
 * lib/memory.mjs 的契约测试。
 * 全部用 os.tmpdir() 里的临时目录，不访问网络、不碰真实共用记忆库。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'

import {
  inspectDatabase,
  recall,
  remember,
  digest,
  rememberDiary,
  memoryHealth,
} from '../lib/memory.mjs'

/** 与伪人插件 qq-sync.mjs 实际建的表结构保持一致（测试里自己建，模块本身不建表）。 */
const OFFICIAL_DDL = `
  CREATE TABLE memory_entries (
    id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, content TEXT NOT NULL, source TEXT NOT NULL,
    sources_json TEXT NOT NULL, video_id TEXT, url TEXT, author TEXT, title TEXT, metadata_json TEXT NOT NULL,
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, origin TEXT NOT NULL DEFAULT 'video',
    status TEXT NOT NULL DEFAULT 'recorded-note', external_key TEXT UNIQUE
  );
  CREATE TABLE memory_dependencies (
    entry_id INTEGER NOT NULL, parent_id INTEGER NOT NULL, parent_updated_at INTEGER NOT NULL,
    PRIMARY KEY(entry_id, parent_id)
  );
  CREATE TABLE memory_source_times(entry_id INTEGER PRIMARY KEY, source_updated_at INTEGER NOT NULL);
  CREATE TABLE qq_sync_state (
    namespace TEXT PRIMARY KEY, policy_hash TEXT NOT NULL, last_message_id INTEGER NOT NULL DEFAULT 0,
    synced_at INTEGER NOT NULL, last_reconciled_id INTEGER NOT NULL DEFAULT 0
  );
  CREATE UNIQUE INDEX memory_external_key ON memory_entries(external_key);
  CREATE INDEX memory_recent ON memory_entries(updated_at DESC, id DESC);
`

function makeTempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xinhu-persona-memory-'))
  t.after(() => {
    try {
      fs.rmSync(dir, { recursive: true, force: true })
    } catch {
      // 清理失败不掩盖测试结果。
    }
  })
  return dir
}

function createOfficialDb(file, { kindCheck = '' } = {}) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const db = new DatabaseSync(file)
  try {
    const ddl = kindCheck ? OFFICIAL_DDL.replace('kind TEXT NOT NULL', `kind TEXT NOT NULL CHECK (${kindCheck})`) : OFFICIAL_DDL
    db.exec(ddl)
  } finally {
    db.close()
  }
  return file
}

function countEntries(file) {
  const db = new DatabaseSync(file, { readOnly: true })
  try {
    return Number(db.prepare('SELECT COUNT(*) AS n FROM memory_entries').get().n)
  } finally {
    db.close()
  }
}

/** 直接写一条底层记录，用于构造排序/类型/截断场景。 */
function insertEntry(file, entry = {}) {
  const now = Date.now()
  const row = {
    kind: 'persona-note',
    content: '内容',
    source: 'test',
    sources_json: '["test"]',
    title: '',
    metadata_json: '{}',
    created_at: now,
    updated_at: now,
    origin: 'video',
    status: 'recorded-note',
    external_key: null,
    ...entry,
  }
  const db = new DatabaseSync(file)
  try {
    const result = db.prepare(
      `INSERT INTO memory_entries
         (kind, content, source, sources_json, title, metadata_json, created_at, updated_at, origin, status, external_key)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      row.kind, row.content, row.source, row.sources_json, row.title, row.metadata_json,
      row.created_at, row.updated_at, row.origin, row.status, row.external_key,
    )
    return Number(result.lastInsertRowid)
  } finally {
    db.close()
  }
}

test('inspectDatabase：空路径与不存在的库都降级返回', (t) => {
  makeTempDir(t)
  const noPath = inspectDatabase('')
  assert.equal(noPath.ok, false)
  assert.equal(noPath.path, '')
  assert.equal(typeof noPath.error, 'string')
  assert.deepEqual(noPath.schema, { columns: [], indexes: [], triggers: [] })
  assert.deepEqual(noPath.tables, [])
  assert.deepEqual(noPath.byKind, [])
  assert.deepEqual(noPath.byOrigin, [])

  const missing = inspectDatabase(path.join(os.tmpdir(), `xinhu-persona-absent-${process.pid}-${Date.now()}.sqlite`))
  assert.equal(missing.ok, false)
  assert.match(missing.error, /共用记忆库/)
  assert.ok(Array.isArray(missing.warnings))
})

test('inspectDatabase：空库结构、统计与警告', (t) => {
  const dir = makeTempDir(t)
  const file = createOfficialDb(path.join(dir, 'shared.sqlite'))
  const info = inspectDatabase(file)
  assert.equal(info.ok, true)
  assert.equal(info.path, file)
  assert.ok(info.tables.includes('memory_entries'))
  assert.ok(info.tables.includes('qq_sync_state'))
  assert.equal(info.schema.columns.length, 15)
  assert.ok(info.schema.columns.includes('external_key'))
  assert.ok(info.schema.indexes.includes('memory_external_key'))
  assert.deepEqual(info.schema.triggers, [])
  assert.equal(info.entries, 0)
  assert.deepEqual(info.byKind, [])
  assert.deepEqual(info.byOrigin, [])
  assert.equal(info.latestUpdatedAt, null)
  assert.equal(info.qqSyncState, 0)
  assert.ok(info.warnings.some((line) => line.includes('还没有任何记忆')))
})

test('inspectDatabase：损坏文件与“别的库”不抛异常', (t) => {
  const dir = makeTempDir(t)
  const corrupt = path.join(dir, 'corrupt.sqlite')
  fs.writeFileSync(corrupt, 'this is definitely not a sqlite database', 'utf8')
  const broken = inspectDatabase(corrupt)
  assert.equal(broken.ok, false)
  assert.match(broken.error, /共用记忆库/)
  assert.deepEqual(broken.schema.columns, [])

  const other = path.join(dir, 'other.sqlite')
  const db = new DatabaseSync(other)
  db.exec('CREATE TABLE something_else (id INTEGER PRIMARY KEY)')
  db.close()
  const otherInfo = inspectDatabase(other)
  assert.equal(otherInfo.ok, false)
  assert.ok(otherInfo.tables.includes('something_else'))
  assert.match(otherInfo.error, /memory_entries/)
})

test('inspectDatabase：只读探测不会建表', (t) => {
  const dir = makeTempDir(t)
  const file = path.join(dir, 'empty.sqlite')
  fs.writeFileSync(file, '')
  const info = inspectDatabase(file)
  assert.equal(info.ok, false)

  const db = new DatabaseSync(file, { readOnly: true })
  try {
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all()
    assert.deepEqual(tables, [])
  } finally {
    db.close()
  }
})

test('inspectDatabase：缺契约列只报警告，不改表', (t) => {
  const dir = makeTempDir(t)
  const file = path.join(dir, 'partial.sqlite')
  const db = new DatabaseSync(file)
  db.exec(`
    CREATE TABLE memory_entries (
      id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, content TEXT NOT NULL,
      source TEXT NOT NULL, updated_at INTEGER NOT NULL
    );
  `)
  db.close()
  const info = inspectDatabase(file)
  assert.equal(info.ok, true)
  assert.ok(info.warnings.some((line) => line.includes('缺少契约列')))
  assert.ok(info.schema.columns.includes('kind'))
  assert.equal(info.schema.columns.includes('external_key'), false)

  const check = new DatabaseSync(file, { readOnly: true })
  try {
    const columns = check.prepare('PRAGMA table_info(memory_entries)').all().map((column) => column.name)
    assert.deepEqual(columns, ['id', 'kind', 'content', 'source', 'updated_at'])
  } finally {
    check.close()
  }
})

test('remember：写入、重复去重、统计与召回字段', (t) => {
  const dir = makeTempDir(t)
  const file = createOfficialDb(path.join(dir, 'shared.sqlite'))

  const first = remember({ dbPath: file, content: '用户喜欢蓝色形象', kind: 'preference', title: '偏好' })
  assert.equal(first.ok, true)
  assert.equal(first.duplicate, false)
  assert.ok(Number.isSafeInteger(first.id) && first.id > 0)

  const again = remember({ dbPath: file, content: '用户喜欢蓝色形象', kind: 'preference', title: '偏好' })
  assert.equal(again.ok, true)
  assert.equal(again.duplicate, true)
  assert.equal(again.id, first.id)
  assert.equal(countEntries(file), 1)

  const info = inspectDatabase(file)
  assert.equal(info.entries, 1)
  assert.deepEqual(info.byKind, [{ kind: 'preference', count: 1 }])
  assert.deepEqual(info.byOrigin, [{ origin: 'video', count: 1 }])
  assert.deepEqual(info.bySource, [{ source: 'xinhu-persona', count: 1 }])
  assert.equal(typeof info.latestUpdatedAt, 'number')

  const found = recall({ dbPath: file })
  assert.equal(found.ok, true)
  assert.equal(found.total, 1)
  assert.equal(found.entries.length, 1)
  const entry = found.entries[0]
  assert.deepEqual(Object.keys(entry).sort(), [
    'content', 'createdAt', 'id', 'kind', 'origin', 'privacy', 'provenance',
    'source', 'status', 'title', 'updatedAt',
  ])
  assert.equal(entry.kind, 'preference')
  assert.equal(entry.title, '偏好')
  assert.equal(entry.origin, 'video')
  assert.equal(entry.privacy, 'shareable')
  assert.equal(entry.provenance, 'xinhu-persona')
  assert.equal(entry.status, 'recorded-note')
  assert.equal(typeof entry.createdAt, 'number')
  assert.equal(entry.createdAt, entry.updatedAt)
  assert.equal(entry.source, 'xinhu-persona')
})

test('remember：非 shareable 记为 qq，默认召回与摘要都隐藏', (t) => {
  const dir = makeTempDir(t)
  const file = createOfficialDb(path.join(dir, 'shared.sqlite'))
  const result = remember({
    dbPath: file,
    content: '这是一条只给自己看的内部分析',
    kind: 'persona-private',
    privacy: 'internal',
  })
  assert.equal(result.ok, true)

  const info = inspectDatabase(file)
  assert.deepEqual(info.byOrigin, [{ origin: 'qq', count: 1 }])

  const hidden = recall({ dbPath: file })
  assert.equal(hidden.total, 0)
  assert.deepEqual(hidden.entries, [])

  const shown = recall({ dbPath: file, includeQQ: true })
  assert.equal(shown.total, 1)
  assert.equal(shown.entries[0].origin, 'qq')
  assert.equal(shown.entries[0].privacy, 'internal')

  const digestHidden = digest({ dbPath: file })
  assert.equal(digestHidden.ok, true)
  assert.equal(digestHidden.text, '')
  assert.equal(digestHidden.entries, 0)

  // 非 shareable / 未知隐私级别即便 includeQQ 也不进摘要；显式 includePrivate 才给主人自己看。
  assert.equal(digest({ dbPath: file, includeQQ: true }).text, '')
  assert.match(digest({ dbPath: file, includeQQ: true, includePrivate: true }).text, /内部分析/)
})

test('remember：空内容、超长内容、库不存在都返回中文错误', (t) => {
  const dir = makeTempDir(t)
  const file = createOfficialDb(path.join(dir, 'shared.sqlite'))

  const empty = remember({ dbPath: file, content: '   ' })
  assert.equal(empty.ok, false)
  assert.match(empty.error, /内容不能为空/)

  const tooLong = remember({ dbPath: file, content: 'x'.repeat(8001) })
  assert.equal(tooLong.ok, false)
  assert.match(tooLong.error, /8000/)
  assert.equal(countEntries(file), 0)

  const exactly = remember({ dbPath: file, content: 'x'.repeat(8000), kind: 'long-note' })
  assert.equal(exactly.ok, true)
  assert.equal(countEntries(file), 1)

  const missing = remember({ dbPath: path.join(dir, 'nope.sqlite'), content: '记一下' })
  assert.equal(missing.ok, false)
  assert.match(missing.error, /先启动一次伪人插件/)
})

test('remember：先 scrubSecrets 再落库', (t) => {
  const dir = makeTempDir(t)
  const file = createOfficialDb(path.join(dir, 'shared.sqlite'))
  const raw = '把 token: sk-abcdefghijklmnop123456 存一下'
  const result = remember({ dbPath: file, content: raw })
  assert.equal(result.ok, true)
  const entry = recall({ dbPath: file }).entries[0]
  assert.equal(entry.content.includes('sk-abcdefghijklmnop123456'), false)
  assert.match(entry.content, /凭据已隐去/)
})

test('remember：外部 key 去重；写失败回滚且不抛', (t) => {
  const dir = makeTempDir(t)
  const file = createOfficialDb(path.join(dir, 'shared.sqlite'))
  const first = remember({ dbPath: file, content: '第一条', externalKey: 'fixed-key' })
  assert.equal(first.duplicate, false)
  const second = remember({ dbPath: file, content: '完全不同的第二条', externalKey: 'fixed-key' })
  assert.equal(second.duplicate, true)
  assert.equal(second.id, first.id)
  assert.equal(countEntries(file), 1)

  const restrictive = createOfficialDb(path.join(dir, 'restrictive.sqlite'), { kindCheck: "kind <> 'boom'" })
  const failed = remember({ dbPath: restrictive, content: '会触发约束的内容', kind: 'boom' })
  assert.equal(failed.ok, false)
  assert.equal(typeof failed.error, 'string')
  assert.equal(countEntries(restrictive), 0)
})

test('recall：排序、模糊查询、kinds 过滤、limit、LIKE 转义与截断', (t) => {
  const dir = makeTempDir(t)
  const file = createOfficialDb(path.join(dir, 'shared.sqlite'))
  const oldest = insertEntry(file, { kind: 'alpha', content: '苹果很甜', title: '水果', updated_at: 1000 })
  const middle = insertEntry(file, { kind: 'beta', content: '香蕉记录', updated_at: 2000 })
  const newest = insertEntry(file, { kind: 'alpha', content: '苹果派做法', updated_at: 3000 })

  const all = recall({ dbPath: file })
  assert.equal(all.ok, true)
  assert.equal(all.total, 3)
  assert.deepEqual(all.entries.map((entry) => entry.id), [newest, middle, oldest])

  const byContent = recall({ dbPath: file, query: '苹果' })
  assert.equal(byContent.total, 2)
  assert.deepEqual(byContent.entries.map((entry) => entry.id), [newest, oldest])

  const byTitle = recall({ dbPath: file, query: '水果' })
  assert.equal(byTitle.total, 1)
  assert.equal(byTitle.entries[0].id, oldest)

  const byKind = recall({ dbPath: file, query: 'alpha' })
  assert.equal(byKind.total, 2)

  const kindsOnly = recall({ dbPath: file, kinds: ['beta'] })
  assert.equal(kindsOnly.total, 1)
  assert.equal(kindsOnly.entries[0].id, middle)

  const limited = recall({ dbPath: file, limit: 1 })
  assert.equal(limited.entries.length, 1)
  assert.equal(limited.total, 3)

  insertEntry(file, { kind: 'percent', content: '进度 100% 完成', updated_at: 4000 })
  const escaped = recall({ dbPath: file, query: '%' })
  assert.equal(escaped.total, 1)
  assert.equal(escaped.entries[0].kind, 'percent')

  const longId = insertEntry(file, { kind: 'long', content: 'x'.repeat(600), updated_at: 5000 })
  const longEntry = recall({ dbPath: file, kinds: ['long'] }).entries[0]
  assert.equal(longEntry.id, longId)
  assert.equal(longEntry.content.length, 500)
  assert.ok(longEntry.content.endsWith('…'))
})

test('recall：损坏库返回 ok:false 不抛', (t) => {
  const dir = makeTempDir(t)
  const corrupt = path.join(dir, 'corrupt.sqlite')
  fs.writeFileSync(corrupt, 'not a database', 'utf8')
  const result = recall({ dbPath: corrupt })
  assert.equal(result.ok, false)
  assert.deepEqual(result.entries, [])
  assert.equal(result.total, 0)
  assert.equal(typeof result.error, 'string')
})

test('digest：过滤视频/小镇/QQ、去重、条数与总长上限', (t) => {
  const dir = makeTempDir(t)
  const file = createOfficialDb(path.join(dir, 'shared.sqlite'))
  insertEntry(file, { kind: 'persona-note', content: '第一条比较长的记忆内容', updated_at: 1000 })
  insertEntry(file, { kind: 'video', content: '视频摘要不该出现', updated_at: 2000 })
  insertEntry(file, { kind: 'town-policy', content: '小镇策略不该出现', updated_at: 3000 })
  insertEntry(file, { kind: 'qq-chat', content: 'QQ 对话不该出现', origin: 'video', updated_at: 4000 })
  insertEntry(file, { kind: 'persona-note', content: 'QQ 来源不该出现', origin: 'qq', updated_at: 5000 })
  // 前 60 字相同视为重复
  insertEntry(file, { kind: 'preference', content: `${'A'.repeat(60)}第一种说法`, updated_at: 6000 })
  insertEntry(file, { kind: 'preference', content: `${'A'.repeat(60)}第二种说法`, updated_at: 7000 })

  const normal = digest({ dbPath: file })
  assert.equal(normal.ok, true)
  assert.match(normal.text, /第一条比较长的记忆内容/)
  assert.equal(normal.text.includes('视频摘要不该出现'), false)
  assert.equal(normal.text.includes('小镇策略不该出现'), false)
  assert.equal(normal.text.includes('QQ 对话不该出现'), false)
  assert.equal(normal.text.includes('QQ 来源不该出现'), false)
  assert.equal(normal.text.includes('第二种说法'), true)
  assert.equal(normal.text.includes('第一种说法'), false)
  assert.equal(normal.entries, normal.text.split('\n').filter((line) => line.startsWith('- ')).length)

  const limitedEntries = digest({ dbPath: file, maxEntries: 1 })
  assert.equal(limitedEntries.entries, 1)
  assert.equal(limitedEntries.text.split('\n').length, 1)

  const limitedChars = digest({ dbPath: file, maxChars: 40 })
  assert.ok(limitedChars.text.length <= 40)
  assert.ok(limitedChars.text.endsWith('…'))

  const withQQ = digest({ dbPath: file, includeQQ: true })
  assert.match(withQQ.text, /QQ 来源不该出现/)

  const empty = createOfficialDb(path.join(dir, 'empty.sqlite'))
  const emptyDigest = digest({ dbPath: empty })
  assert.deepEqual({ ok: emptyDigest.ok, text: emptyDigest.text, entries: emptyDigest.entries }, { ok: true, text: '', entries: 0 })

  const missing = digest({ dbPath: path.join(dir, 'nope.sqlite') })
  assert.equal(missing.ok, false)
  assert.match(missing.error, /共用记忆库/)
})

test('rememberDiary：kind 固定、默认标题用日期', (t) => {
  const dir = makeTempDir(t)
  const file = createOfficialDb(path.join(dir, 'shared.sqlite'))
  const result = rememberDiary({ dbPath: file, content: '今天剪完一条卡点视频', date: '2026-12-06' })
  assert.equal(result.ok, true)
  const diary = recall({ dbPath: file, kinds: ['persona-diary'] })
  assert.equal(diary.total, 1)
  assert.equal(diary.entries[0].kind, 'persona-diary')
  assert.equal(diary.entries[0].title, '2026-12-06 日记')
  assert.equal(diary.entries[0].origin, 'video')

  const custom = rememberDiary({ dbPath: file, content: '另一篇', title: '自定义标题' })
  assert.equal(custom.ok, true)
  const all = recall({ dbPath: file, kinds: ['persona-diary'] })
  assert.equal(all.total, 2)
  assert.ok(all.entries.some((entry) => entry.title === '自定义标题'))
})

test('memoryHealth：紧凑子集与失败降级', (t) => {
  const dir = makeTempDir(t)
  const file = createOfficialDb(path.join(dir, 'shared.sqlite'))
  remember({ dbPath: file, content: '健康检查用的一条记忆', kind: 'persona-note' })
  const health = memoryHealth({ dbPath: file })
  assert.equal(health.ok, true)
  assert.equal(health.path, file)
  assert.equal(health.entries, 1)
  assert.equal(typeof health.latestUpdatedAt, 'number')
  assert.ok(Array.isArray(health.byKind))
  assert.equal(health.byKind[0].kind, 'persona-note')
  assert.ok(Array.isArray(health.bySource))
  assert.equal(health.bySource[0].source, 'xinhu-persona')
  assert.equal(health.qqSyncState, 0)
  assert.equal('error' in health, false)

  const missing = memoryHealth({ dbPath: path.join(dir, 'nope.sqlite') })
  assert.equal(missing.ok, false)
  assert.equal(typeof missing.error, 'string')
  assert.equal(missing.entries, 0)
  assert.deepEqual(missing.byKind, [])

  const corrupt = path.join(dir, 'corrupt.sqlite')
  fs.writeFileSync(corrupt, 'broken', 'utf8')
  assert.equal(memoryHealth({ dbPath: corrupt }).ok, false)
})

test('privacy：私密条目默认不进摘要，recall includePrivate=false 时 total 与结果一致', (t) => {
  const dir = makeTempDir(t)
  const file = createOfficialDb(path.join(dir, 'shared.sqlite'))
  remember({ dbPath: file, content: '公开记忆一', kind: 'persona-note', privacy: 'shareable' })
  remember({ dbPath: file, content: '主人私密记忆', kind: 'persona-note', privacy: 'owner-private' })
  remember({ dbPath: file, content: 'QQ 私密记忆', kind: 'qq-note', privacy: 'qq-private' })

  const digestDefault = digest({ dbPath: file })
  assert.equal(digestDefault.ok, true)
  assert.equal(digestDefault.text.includes('公开记忆一'), true)
  assert.equal(digestDefault.text.includes('主人私密记忆'), false)
  assert.equal(digestDefault.text.includes('QQ 私密记忆'), false)

  const digestAll = digest({ dbPath: file, includePrivate: true, includeQQ: true })
  assert.equal(digestAll.text.includes('主人私密记忆'), true)

  const hidden = recall({ dbPath: file, includePrivate: false })
  assert.equal(hidden.ok, true)
  assert.equal(hidden.total, 1)
  assert.equal(hidden.entries.length, 1)
  assert.equal(hidden.entries[0].content.includes('公开记忆一'), true)

  const visible = recall({ dbPath: file, includePrivate: true })
  assert.equal(visible.ok, true)
  assert.equal(visible.total, 2) // QQ origin 默认排除；owner-private 在本地可见
  assert.equal(visible.entries.length, 2)

  const withQQ = recall({ dbPath: file, includePrivate: true, includeQQ: true })
  assert.equal(withQQ.total, 3)
})
