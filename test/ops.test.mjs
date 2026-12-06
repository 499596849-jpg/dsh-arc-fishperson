/**
 * lib/ops.mjs 的契约测试。
 * 全部用 os.tmpdir() 下的临时目录构造伪人插件的 state/memory 快照，
 * 不访问网络、不读写真实插件数据，测完删除临时目录。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'

import {
  collectHealth,
  formatHealth,
  healthSnapshotPath,
  readLastHealth,
  writeLastHealth,
} from '../lib/ops.mjs'

const DAY_MS = 24 * 3600_000
const NOW = Date.parse('2026-12-06T04:00:00Z') // 上海时间 2026-12-06 12:00
const TODAY = '2026-12-06'

const MEMORY_DDL = `
  CREATE TABLE memory_entries (
    id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, content TEXT NOT NULL, source TEXT NOT NULL,
    sources_json TEXT NOT NULL, title TEXT, metadata_json TEXT NOT NULL, created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL, origin TEXT NOT NULL, status TEXT NOT NULL, external_key TEXT UNIQUE
  );
  CREATE TABLE qq_sync_state (
    namespace TEXT PRIMARY KEY, policy_hash TEXT NOT NULL, last_message_id INTEGER NOT NULL DEFAULT 0,
    synced_at INTEGER NOT NULL, last_reconciled_id INTEGER NOT NULL DEFAULT 0
  );
`

function makeTempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xinhu-persona-ops-'))
  t.after(() => {
    try {
      fs.rmSync(dir, { recursive: true, force: true })
    } catch {
      // 清理失败不掩盖测试结果。
    }
  })
  return dir
}

function makeDouyin(root, overrides = {}) {
  const stateDir = path.join(root, 'state')
  const memoryDir = path.join(root, 'memory')
  return {
    available: true,
    locationFile: path.join(root, 'runtime-location.json'),
    locationError: '',
    stateDir,
    memoryDir,
    memoryDbPath: path.join(memoryDir, 'shared.sqlite'),
    personaCardPath: path.join(memoryDir, 'persona', 'role-card.md'),
    personaStatePath: path.join(memoryDir, 'persona', 'state.json'),
    reportsDir: path.join(memoryDir, 'reports', 'videos'),
    videoPolicyPath: path.join(stateDir, 'video-policy.json'),
    watchStatePath: path.join(stateDir, 'watch-state.json'),
    watchOptionsPath: path.join(stateDir, 'watch-options.json'),
    scheduleRunsPath: path.join(stateDir, 'watch-schedule-runs.json'),
    schedulePolicyPath: path.join(stateDir, 'watch-schedule-policy.json'),
    budgetPath: path.join(stateDir, 'watch-budget.json'),
    usageDir: path.join(stateDir, 'usage'),
    videoUsagePath: path.join(stateDir, 'video-usage.json'),
    watchLoopLockPath: path.join(stateDir, 'watch-loop.lock'),
    videoSessionsPath: path.join(stateDir, 'video-sessions.json'),
    ...overrides,
  }
}

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, JSON.stringify(value, null, 2), 'utf8')
  return file
}

function writeText(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, text, 'utf8')
  return file
}

function writeUsage(dir, date, records) {
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, `${date}.jsonl`), `${records.map((record) => JSON.stringify(record)).join('\n')}\n`, 'utf8')
}

function createMemoryDb(file) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const db = new DatabaseSync(file)
  try {
    db.exec(MEMORY_DDL)
  } finally {
    db.close()
  }
  return file
}

function writeReport(dir, date) {
  return writeText(path.join(dir, `${date}.md`), `# ${date} 视频日报\n\n- 今天看了几条视频。\n`)
}

function scheduleRuns(runs) {
  return {
    version: 1,
    runs: runs.map((status, index) => {
      const at = NOW - (runs.length - index) * 600_000
      const iso = new Date(at).toISOString()
      return { status, startAt: at, startedAt: iso, completedAt: iso, key: `${at}:${at + 600_000}` }
    }),
  }
}

/** 构造一个“一切正常”的伪人插件数据快照。 */
function seedHealthy(douyin, now = NOW) {
  writeJson(douyin.videoPolicyPath, {
    version: 1,
    timeZone: 'Asia/Shanghai',
    windows: ['08:00-08:10', '12:00-12:10', '18:00-18:10'],
  })
  writeJson(douyin.schedulePolicyPath, { enabled: true, maxRequests: 100 })
  writeJson(douyin.scheduleRunsPath, scheduleRuns(['started', 'occupied', 'started']))
  writeJson(douyin.watchStatePath, {
    status: 'idle',
    lastError: '',
    updatedAt: new Date(now - 600_000).toISOString(),
  })
  writeJson(douyin.videoUsagePath, {
    version: 1,
    days: { [dateInShanghaiTest(now)]: 120 },
    active: null,
  })
  writeJson(douyin.personaStatePath, {
    version: 1,
    generation: 3,
    interests: [
      { topic: 'AI 漫剧', signal: 'like', updatedAt: now - 3600_000 },
      { topic: '外卖日常', signal: 'neutral', updatedAt: now - 7200_000 },
    ],
  })
  createMemoryDb(douyin.memoryDbPath)
  writeUsage(douyin.usageDir, dateInShanghaiTest(now), [
    { at: new Date(now - 3600_000).toISOString(), usage: { promptTokens: 10, completionTokens: 5, totalTokens: 15 } },
    { at: new Date(now - 1800_000).toISOString(), usage: { promptTokens: 12, completionTokens: 6, totalTokens: 18 } },
  ])
  writeReport(douyin.reportsDir, dateInShanghaiTest(now))
}

/** 上海日期（与 util.dateInShanghai 一致，测试里独立实现避免依赖被测模块）。 */
function dateInShanghaiTest(timestamp) {
  return new Date(timestamp + 8 * 3600_000).toISOString().slice(0, 10)
}

function findCheck(health, id) {
  const check = health.checks.find((item) => item.id === id)
  assert.ok(check, `缺少检查项 ${id}`)
  return check
}

test('collectHealth：健康快照 status=ok，覆盖契约 14 项检查（含 1.5.0 三项与版本兼容）', (t) => {
  const root = makeTempDir(t)
  const douyin = makeDouyin(root)
  seedHealthy(douyin)

  const health = collectHealth({ douyin, config: {}, now: NOW })
  assert.equal(health.status, 'ok')
  assert.equal(health.generatedAt, NOW)
  assert.deepEqual(health.checks.map((check) => check.id), [
    'douyin-runtime',
    'douyin-version',
    'policy-over-limit',
    'policy-disabled',
    'schedule-failures',
    'lock-stale',
    'watch-failed',
    'watch-needs-user',
    'watch-switch',
    'usage-video-ledger',
    'token-gap',
    'interest-stalled',
    'report-missing',
    'memory-unreadable',
  ])
  for (const required of [
    'douyin-version', 'policy-over-limit', 'policy-disabled', 'schedule-failures', 'lock-stale',
    'watch-failed', 'watch-needs-user', 'watch-switch', 'token-gap', 'usage-video-ledger',
    'interest-stalled', 'report-missing', 'memory-unreadable',
  ]) {
    assert.equal(findCheck(health, required).status, 'ok', `${required} 应为 ok`)
  }
  for (const check of health.checks) {
    assert.equal(check.status, 'ok')
    assert.equal(typeof check.summary, 'string')
    assert.equal(typeof check.evidence, 'string')
    assert.equal(typeof check.fix, 'string')
    assert.ok(check.evidence.length <= 161)
    assert.ok(check.fix.length <= 161)
  }

  const { schedule, watch, lock, usage, persona, reports, policy, memory } = health.stats
  assert.deepEqual(schedule, {
    total: 3,
    started: 2,
    failed: 0,
    occupied: 1,
    acknowledged: 0,
    failures24h: 0,
    lastStartedAt: NOW - 600_000,
    lastFailedAt: null,
    consecutiveFailures: 0,
  })
  assert.equal(watch.status, 'idle')
  assert.equal(watch.updatedAt, NOW - 600_000)
  assert.deepEqual(lock, { present: false, alive: false, pid: null })
  assert.equal(usage.latestDate, TODAY)
  assert.equal(usage.gapDays, 0)
  assert.equal(usage.requests3d, 2)
  assert.equal(usage.nullTokens3d, 0)
  assert.equal(health.stats.videoUsage.present, true)
  assert.equal(health.stats.videoUsage.todaySeconds, 120)
  assert.equal(persona.interests, 2)
  assert.equal(persona.neutral, 1)
  assert.equal(persona.stalledDays, 0)
  assert.equal(typeof persona.lastUpdatedAt, 'number')
  assert.equal(reports.latestDate, TODAY)
  assert.equal(reports.missingToday, false)
  assert.deepEqual(policy, { windows: 3, enabled: true, windowLimit: 16, overLimit: false })
  assert.equal(memory.ok, true)
  assert.equal(memory.entries, 0)
  assert.equal('error' in memory, false)
})

test('collectHealth：视频时段超过 16 个 -> critical', (t) => {
  const root = makeTempDir(t)
  const douyin = makeDouyin(root)
  seedHealthy(douyin)
  writeJson(douyin.videoPolicyPath, {
    version: 1,
    windows: Array.from({ length: 17 }, (_, index) => `0${index}:00-0${index}:10`),
  })

  const health = collectHealth({ douyin, config: {}, now: NOW })
  assert.equal(health.status, 'critical')
  assert.equal(findCheck(health, 'policy-over-limit').status, 'critical')
  assert.match(findCheck(health, 'policy-over-limit').summary, /17/)
  assert.equal(health.stats.policy.overLimit, true)
  assert.equal(health.stats.policy.windows, 17)
  assert.equal(health.stats.policy.windowLimit, 16)
})

test('collectHealth：定时开关关闭 -> warn', (t) => {
  const root = makeTempDir(t)
  const douyin = makeDouyin(root)
  seedHealthy(douyin)
  writeJson(douyin.schedulePolicyPath, { enabled: false, maxRequests: 100 })

  const health = collectHealth({ douyin, config: {}, now: NOW })
  assert.equal(health.status, 'warn')
  assert.equal(findCheck(health, 'policy-disabled').status, 'warn')
  assert.equal(health.stats.policy.enabled, false)
})

test('collectHealth：连续失败 3 次 critical、2 次 warn，阈值可调', (t) => {
  const root = makeTempDir(t)
  const douyin = makeDouyin(root)

  seedHealthy(douyin)
  writeJson(douyin.scheduleRunsPath, scheduleRuns(['failed', 'failed', 'failed']))
  const critical = collectHealth({ douyin, config: {}, now: NOW })
  assert.equal(critical.stats.schedule.consecutiveFailures, 3)
  assert.equal(critical.stats.schedule.failures24h, 3)
  assert.equal(critical.stats.schedule.failed, 3)
  assert.equal(findCheck(critical, 'schedule-failures').status, 'critical')
  assert.equal(critical.status, 'critical')

  writeJson(douyin.scheduleRunsPath, scheduleRuns(['started', 'failed', 'failed']))
  const warn = collectHealth({ douyin, config: {}, now: NOW })
  assert.equal(warn.stats.schedule.consecutiveFailures, 2)
  assert.equal(findCheck(warn, 'schedule-failures').status, 'warn')
  assert.equal(warn.status, 'warn')

  // 失败不在尾部时只看近 24h 次数；阈值调高到 5 就不该报。
  writeJson(douyin.scheduleRunsPath, scheduleRuns(['failed', 'failed', 'started']))
  const thresholdHigh = collectHealth({ douyin, config: { ops: { failureAlertThreshold: 5 } }, now: NOW })
  assert.equal(thresholdHigh.stats.schedule.consecutiveFailures, 0)
  assert.equal(thresholdHigh.stats.schedule.failures24h, 2)
  assert.equal(findCheck(thresholdHigh, 'schedule-failures').status, 'ok')
})

test('collectHealth：残留锁 warn、存活锁 ok', (t) => {
  const root = makeTempDir(t)
  const douyin = makeDouyin(root)
  seedHealthy(douyin)

  writeJson(douyin.watchLoopLockPath, { pid: 2_147_483_647, startedAt: NOW })
  const stale = collectHealth({ douyin, config: {}, now: NOW })
  assert.equal(stale.stats.lock.present, true)
  assert.equal(stale.stats.lock.alive, false)
  assert.equal(stale.stats.lock.pid, 2_147_483_647)
  assert.equal(findCheck(stale, 'lock-stale').status, 'warn')

  writeJson(douyin.watchLoopLockPath, { pid: process.pid })
  const alive = collectHealth({ douyin, config: {}, now: NOW })
  assert.equal(alive.stats.lock.alive, true)
  assert.equal(findCheck(alive, 'lock-stale').status, 'ok')

  // 纯文本 pid 也要能读
  writeText(douyin.watchLoopLockPath, String(process.pid))
  const plain = collectHealth({ douyin, config: {}, now: NOW })
  assert.equal(plain.stats.lock.pid, process.pid)
  assert.equal(plain.stats.lock.alive, true)
})

test('collectHealth：最近观看失败 -> warn 且带 lastError', (t) => {
  const root = makeTempDir(t)
  const douyin = makeDouyin(root)
  seedHealthy(douyin)
  writeJson(douyin.watchStatePath, {
    status: 'failed',
    lastError: 'DSH 自主观看决策未完整返回（error），未执行动作。',
    updatedAt: new Date(NOW - 300_000).toISOString(),
  })

  const health = collectHealth({ douyin, config: {}, now: NOW })
  assert.equal(health.status, 'warn')
  const check = findCheck(health, 'watch-failed')
  assert.equal(check.status, 'warn')
  assert.equal(health.stats.watch.status, 'failed')
  assert.match(check.evidence, /决策未完整返回/)
})

test('collectHealth：近 3 天 token 空占比超过 20% -> warn', (t) => {
  const root = makeTempDir(t)
  const douyin = makeDouyin(root)
  seedHealthy(douyin)
  writeUsage(douyin.usageDir, TODAY, [
    { usage: { promptTokens: null, completionTokens: null, totalTokens: null } },
    { usage: { promptTokens: null, completionTokens: null, totalTokens: null } },
    { usage: { promptTokens: 1, completionTokens: 2, totalTokens: 3 } },
    { usage: null },
    { usage: { promptTokens: 5, completionTokens: 5, totalTokens: 10 } },
  ])

  const health = collectHealth({ douyin, config: {}, now: NOW })
  assert.equal(health.stats.usage.requests3d, 5)
  assert.equal(health.stats.usage.nullTokens3d, 3)
  assert.equal(findCheck(health, 'token-gap').status, 'warn')
  assert.match(findCheck(health, 'token-gap').summary, /60%/)
  assert.equal(health.status, 'warn')
})

test('collectHealth：兴趣停滞 warn/critical、全 neutral warn', (t) => {
  const root = makeTempDir(t)
  const douyin = makeDouyin(root)
  seedHealthy(douyin)

  writeJson(douyin.personaStatePath, {
    version: 1,
    interests: [
      { topic: 'AI 漫剧', signal: 'like', updatedAt: NOW - 8 * DAY_MS },
      { topic: '游戏', signal: 'dislike', updatedAt: NOW - 9 * DAY_MS },
    ],
  })
  const stalled = collectHealth({ douyin, config: {}, now: NOW })
  assert.equal(stalled.stats.persona.stalledDays, 8)
  assert.equal(findCheck(stalled, 'interest-stalled').status, 'warn')

  writeJson(douyin.personaStatePath, {
    version: 1,
    interests: [{ topic: 'AI 漫剧', signal: 'like', updatedAt: NOW - 15 * DAY_MS }],
  })
  const critical = collectHealth({ douyin, config: {}, now: NOW })
  assert.equal(critical.stats.persona.stalledDays, 15)
  assert.equal(findCheck(critical, 'interest-stalled').status, 'critical')
  assert.equal(critical.status, 'critical')

  writeJson(douyin.personaStatePath, {
    version: 1,
    interests: [
      { topic: 'AI 漫剧', signal: 'neutral', updatedAt: NOW - 1000 },
      { topic: '游戏', signal: 'neutral', updatedAt: NOW - 2000 },
    ],
  })
  const allNeutral = collectHealth({ douyin, config: {}, now: NOW })
  assert.equal(allNeutral.stats.persona.neutral, 2)
  assert.equal(findCheck(allNeutral, 'interest-stalled').status, 'warn')
})

test('collectHealth：22 点后缺当天日报 -> warn，22 点前不报', (t) => {
  const root = makeTempDir(t)
  const douyin = makeDouyin(root)
  const lateNow = Date.parse('2026-12-06T14:30:00Z') // 上海 22:30
  seedHealthy(douyin, lateNow)
  writeReport(douyin.reportsDir, '2026-12-05')
  fs.rmSync(path.join(douyin.reportsDir, `${TODAY}.md`))

  const late = collectHealth({ douyin, config: {}, now: lateNow })
  assert.equal(late.stats.reports.missingToday, true)
  assert.equal(late.stats.reports.latestDate, '2026-12-05')
  assert.equal(findCheck(late, 'report-missing').status, 'warn')
  assert.equal(late.status, 'warn')

  const noon = collectHealth({ douyin, config: {}, now: NOW })
  assert.equal(findCheck(noon, 'report-missing').status, 'ok')
})

test('collectHealth：记忆库损坏 -> warn，缺库 -> 不 warn', (t) => {
  const root = makeTempDir(t)
  const douyin = makeDouyin(root)
  seedHealthy(douyin)
  writeText(douyin.memoryDbPath, 'this is not a sqlite database')

  const broken = collectHealth({ douyin, config: {}, now: NOW })
  assert.equal(broken.stats.memory.ok, false)
  assert.equal(typeof broken.stats.memory.error, 'string')
  assert.equal(findCheck(broken, 'memory-unreadable').status, 'warn')
  assert.equal(broken.status, 'warn')

  fs.rmSync(douyin.memoryDbPath)
  const missing = collectHealth({ douyin, config: {}, now: NOW })
  assert.equal(missing.stats.memory.ok, false)
  assert.equal(findCheck(missing, 'memory-unreadable').status, 'ok')
})

test('collectHealth：所有文件缺失时降级不抛', (t) => {
  const root = makeTempDir(t)
  const douyin = makeDouyin(root)

  const health = collectHealth({ douyin, config: {}, now: NOW })
  assert.ok(['ok', 'warn', 'critical'].includes(health.status))
  assert.equal(health.checks.length, 14)
  assert.equal(health.stats.schedule.total, 0)
  assert.equal(health.stats.schedule.failures24h, 0)
  assert.equal(health.stats.lock.present, false)
  assert.equal(health.stats.usage.latestDate, '')
  assert.equal(health.stats.usage.requests3d, 0)
  assert.equal(health.stats.persona.interests, 0)
  assert.equal(health.stats.reports.missingToday, true)
  assert.equal(health.stats.policy.windows, 0)
  // 没有定时开关记录时按“关”处理，给一条 warn 提示是预期行为。
  assert.equal(findCheck(health, 'policy-disabled').status, 'warn')

  const withoutDouyin = collectHealth({ now: NOW })
  assert.ok(['ok', 'warn', 'critical'].includes(withoutDouyin.status))
  assert.equal(withoutDouyin.checks.length, 14)
})

test('collectHealth：伪人插件版本兼容判定（ok / 太旧 / 2.x / 未安装）', (t) => {
  const root = makeTempDir(t)
  const douyin = makeDouyin(root)
  seedHealthy(douyin)

  const ok = collectHealth({ douyin, douyinPlugin: { installed: true, version: '1.5.0' }, config: {}, now: NOW })
  assert.equal(findCheck(ok, 'douyin-version').status, 'ok')
  assert.equal(ok.stats.douyin.version, '1.5.0')

  const tooOld = collectHealth({ douyin, douyinPlugin: { installed: true, version: '1.3.0' }, config: {}, now: NOW })
  assert.equal(findCheck(tooOld, 'douyin-version').status, 'warn')

  const tooNew = collectHealth({ douyin, douyinPlugin: { installed: true, version: '2.0.0' }, config: {}, now: NOW })
  assert.equal(findCheck(tooNew, 'douyin-version').status, 'warn')
  assert.match(findCheck(tooNew, 'douyin-version').evidence, /1\.x|2\.x/)

  const untested = collectHealth({ douyin, douyinPlugin: { installed: true, version: '1.6.0' }, config: {}, now: NOW })
  assert.equal(findCheck(untested, 'douyin-version').status, 'warn')

  const absent = collectHealth({ douyin, douyinPlugin: { installed: false, version: '' }, config: {}, now: NOW })
  assert.equal(findCheck(absent, 'douyin-version').status, 'ok')
  assert.equal(absent.stats.douyin.version, '')
})

test('collectHealth：state 文件损坏也降级不抛', (t) => {
  const root = makeTempDir(t)
  const douyin = makeDouyin(root)
  writeText(douyin.videoPolicyPath, '{ not json')
  writeText(douyin.scheduleRunsPath, '\u0000broken')
  writeText(douyin.schedulePolicyPath, '[]')
  writeText(douyin.watchStatePath, '{oops')
  writeText(douyin.personaStatePath, 'not json at all')
  writeText(douyin.watchLoopLockPath, 'garbage lock file')
  writeUsage(douyin.usageDir, TODAY, [
    { usage: { promptTokens: null, completionTokens: null, totalTokens: null } },
    { usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 } },
  ])
  fs.appendFileSync(path.join(douyin.usageDir, `${TODAY}.jsonl`), '{truncated json\n')
  writeText(douyin.memoryDbPath, 'broken db bytes')

  const health = collectHealth({ douyin, config: {}, now: NOW })
  assert.ok(['warn', 'critical'].includes(health.status))
  assert.equal(health.checks.length, 14)
  assert.equal(health.stats.policy.windows, 0)
  assert.equal(health.stats.policy.enabled, false)
  assert.equal(health.stats.schedule.total, 0)
  assert.equal(health.stats.watch.status, '')
  assert.equal(health.stats.lock.present, true)
  assert.equal(health.stats.lock.alive, false)
  assert.equal(health.stats.persona.interests, 0)
  assert.equal(health.stats.usage.requests3d, 2)
  assert.equal(findCheck(health, 'lock-stale').status, 'warn')
  assert.equal(findCheck(health, 'memory-unreadable').status, 'warn')
})

test('collectHealth：1.5.0 needs_user / 换片诊断 / 播放时长账本', (t) => {
  const root = makeTempDir(t)
  const douyin = makeDouyin(root)
  seedHealthy(douyin)
  writeJson(douyin.watchStatePath, {
    status: 'needs_user',
    phase: 'idle',
    lastError: '直播样式预览换片未确认，未重复输入。',
    lastErrorCode: null,
    recovery: { action: 'diagnostics', message: '直播样式预览换片未确认，未重复输入。' },
    lastSwitchDiagnostic: {
      version: 1,
      kind: 'video-switch-failure',
      at: new Date(NOW - 60_000).toISOString(),
      tool: 'douyin_next',
      stage: 'controller-result',
      reasonCode: 'switch-not-confirmed',
      changed: false,
      selection: { candidateCount: 2, ambiguous: true },
    },
    updatedAt: new Date(NOW - 60_000).toISOString(),
  })
  writeJson(douyin.scheduleRunsPath, {
    version: 1,
    runs: [
      {
        status: 'failed',
        key: 'k1',
        startAt: NOW - 120_000,
        startedAt: new Date(NOW - 120_000).toISOString(),
        completedAt: new Date(NOW - 60_000).toISOString(),
        error: '直播样式预览换片未确认，未重复输入。',
      },
      {
        status: 'acknowledged',
        key: 'k2',
        startAt: NOW - 600_000,
        startedAt: new Date(NOW - 600_000).toISOString(),
        completedAt: new Date(NOW - 540_000).toISOString(),
      },
    ],
  })
  writeJson(douyin.videoUsagePath, { version: 1, days: {}, active: null })

  const health = collectHealth({ douyin, config: {}, now: NOW })
  const needs = findCheck(health, 'watch-needs-user')
  assert.equal(needs.status, 'warn')
  assert.match(needs.fix, /开始自主观看|下一时段/)
  const switchCheck = findCheck(health, 'watch-switch')
  assert.equal(switchCheck.status, 'warn')
  assert.match(switchCheck.evidence, /switch-not-confirmed/)
  assert.equal(health.stats.watch.phase, 'idle')
  assert.equal(health.stats.watch.recovery.action, 'diagnostics')
  assert.equal(health.stats.watch.switchFailure.reasonCode, 'switch-not-confirmed')
  assert.equal(health.stats.schedule.acknowledged, 1)
  assert.equal(findCheck(health, 'usage-video-ledger').status, 'ok')
  assert.equal(health.stats.videoUsage.present, true)
  assert.equal(health.stats.videoUsage.todaySeconds, 0)
})

test('collectHealth：只读，不修改伪人插件 state 文件', (t) => {
  const root = makeTempDir(t)
  const douyin = makeDouyin(root)
  seedHealthy(douyin)

  const watched = [douyin.videoPolicyPath, douyin.scheduleRunsPath, douyin.personaStatePath, douyin.memoryDbPath]
  const before = watched.map((file) => ({
    file,
    content: fs.readFileSync(file),
    mtimeMs: fs.statSync(file).mtimeMs,
  }))
  collectHealth({ douyin, config: {}, now: NOW })
  for (const snapshot of before) {
    assert.deepEqual(fs.readFileSync(snapshot.file), snapshot.content, `${snapshot.file} 内容被改动`)
    assert.equal(fs.statSync(snapshot.file).mtimeMs, snapshot.mtimeMs, `${snapshot.file} mtime 被改动`)
  }
  assert.equal(fs.existsSync(douyin.watchLoopLockPath), false)
})

test('formatHealth：正常只计通过数，异常带 fix 且总长 ≤1200', (t) => {
  const root = makeTempDir(t)
  const douyin = makeDouyin(root)
  seedHealthy(douyin)
  const healthy = collectHealth({ douyin, config: {}, now: NOW })

  const healthyText = formatHealth(healthy)
  assert.match(healthyText, /正常（ok）/)
  assert.match(healthyText, /统计：通过 14\/14 项/)
  assert.equal(/- \[/.test(healthyText), false)
  assert.ok(healthyText.length <= 1200)

  writeJson(douyin.videoPolicyPath, { windows: Array.from({ length: 20 }, (_, index) => `${index}:00`) })
  const broken = collectHealth({ douyin, config: {}, now: NOW })
  const brokenText = formatHealth(broken)
  assert.match(brokenText, /严重（critical）/)
  assert.match(brokenText, /- \[critical\]/)
  assert.match(brokenText, /→/)
  assert.ok(brokenText.length <= 1200)

  const synthetic = {
    status: 'critical',
    generatedAt: NOW,
    checks: Array.from({ length: 10 }, (_, index) => ({
      id: `problem-${index}`,
      status: 'warn',
      summary: `第 ${index} 个问题说明`,
      evidence: 'evidence',
      fix: '对应的修复办法',
    })),
    stats: {},
  }
  const syntheticText = formatHealth(synthetic)
  assert.match(syntheticText, /还有 2 项未列出/)
  assert.ok(syntheticText.length <= 1200)
  assert.match(syntheticText, /统计：通过 0\/10 项/)

  assert.equal(typeof formatHealth(null), 'string')
  assert.match(formatHealth(null), /看门狗/)
})

test('writeLastHealth / readLastHealth：往返、过期、未来与坏数据', (t) => {
  const root = makeTempDir(t)
  const dataDir = path.join(root, 'persona-data')
  assert.equal(healthSnapshotPath(dataDir), path.join(dataDir, 'ops', 'health.json'))
  assert.equal(healthSnapshotPath(''), '')

  const health = { status: 'ok', generatedAt: NOW, checks: [], stats: {} }
  const written = writeLastHealth(dataDir, health)
  assert.equal(written.ok, true)
  assert.equal(written.path, path.join(dataDir, 'ops', 'health.json'))
  assert.deepEqual(fs.readdirSync(path.join(dataDir, 'ops')), ['health.json'])

  const fresh = readLastHealth(dataDir, NOW + 1000)
  assert.equal(fresh.ok, true)
  assert.equal(fresh.ageMs, 1000)
  assert.equal(fresh.health.status, 'ok')

  writeLastHealth(dataDir, { ...health, generatedAt: NOW - 25 * 3600_000 })
  const expired = readLastHealth(dataDir, NOW)
  assert.equal(expired.ok, false)
  assert.match(expired.error, /过期/)

  writeLastHealth(dataDir, { ...health, generatedAt: NOW + 10 * 3600_000 })
  const future = readLastHealth(dataDir, NOW)
  assert.equal(future.ok, false)
  assert.match(future.error, /时间异常/)

  writeJson(path.join(dataDir, 'ops', 'health.json'), { foo: 'bar' })
  const malformed = readLastHealth(dataDir, NOW)
  assert.equal(malformed.ok, false)
  assert.match(malformed.error, /格式/)

  writeText(path.join(dataDir, 'ops', 'health.json'), '{broken json')
  const corrupt = readLastHealth(dataDir, NOW)
  assert.equal(corrupt.ok, false)
  assert.match(corrupt.error, /无法解析/)

  const emptyDir = path.join(root, 'empty')
  fs.mkdirSync(emptyDir, { recursive: true })
  const missing = readLastHealth(emptyDir, NOW)
  assert.equal(missing.ok, false)
  assert.match(missing.error, /还没有/)

  assert.equal(writeLastHealth('', health).ok, false)
  assert.equal(writeLastHealth(dataDir, null).ok, false)
  assert.equal(readLastHealth('', NOW).ok, false)
})
