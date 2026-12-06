/**
 * 伪人插件运行看门狗（只读）。
 *
 * 输入是 lib/paths.mjs 的 detectDouyin() 结果；本模块只读取那个目录下的
 * state / memory 文件，不修改伪人插件的任何状态，也不写它的目录。
 * 所有文件缺失 / 损坏都降级处理，不抛异常。
 *
 * 返回结构与检查项见 docs/MEMORY-CONTRACT.md 与 README。
 */
import fs from 'node:fs'
import path from 'node:path'
import {
  exists,
  readText,
  readJsonState,
  writeJsonAtomic,
  dateInShanghai,
  hourInShanghai,
  clampInt,
  compact,
  formatError,
  isPidAlive,
} from './util.mjs'
import { memoryHealth } from './memory.mjs'
import { assessDouyinVersion, compatibilityCheckStatus } from './compat.mjs'

const DAY_MS = 24 * 3600_000
const HOUR_MS = 3600_000
const WINDOW_LIMIT = 16
const HEALTH_TEXT_MAX = 1200
const USAGE_MAX_LINES = 4000
const USAGE_MAX_BYTES = 512 * 1024
const SNAPSHOT_MAX_AGE_MS = 24 * HOUR_MS
const SEVERITY = { ok: 0, info: 0, warn: 1, critical: 2 }

function jsonValue(file) {
  if (typeof file !== 'string' || !file) return { ok: false, value: null }
  const result = readJsonState(file)
  return result.ok && result.value && typeof result.value === 'object' && !Array.isArray(result.value)
    ? { ok: true, value: result.value }
    : { ok: false, value: null }
}

function parseTime(value) {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) return value
  if (typeof value === 'string' && value) {
    const parsed = Date.parse(value)
    if (Number.isFinite(parsed)) return parsed
  }
  return null
}

function dayDiff(fromDate, toDate) {
  const from = Date.parse(`${fromDate}T00:00:00Z`)
  const to = Date.parse(`${toDate}T00:00:00Z`)
  if (!Number.isFinite(from) || !Number.isFinite(to)) return 0
  return Math.round((to - from) / DAY_MS)
}

function formatShanghaiTime(timestamp) {
  const value = Number(timestamp)
  if (!Number.isFinite(value)) return '未知时间'
  return new Date(value + 8 * HOUR_MS).toISOString().slice(0, 16).replace('T', ' ')
}

function pushCheck(checks, id, status, summary, evidence = '', fix = '') {
  checks.push({
    id,
    status,
    summary: compact(summary, 120),
    evidence: compact(evidence, 160),
    fix: compact(fix, 160),
  })
}

function runTimestamp(run) {
  for (const key of ['completedAt', 'startedAt']) {
    const parsed = Date.parse(String(run[key] == null ? '' : run[key]))
    if (Number.isFinite(parsed)) return parsed
  }
  const numeric = Number(run.startAt)
  return Number.isFinite(numeric) && numeric > 0 ? numeric : null
}

function collectSchedule(file, now) {
  const stats = {
    total: 0,
    started: 0,
    failed: 0,
    occupied: 0,
    acknowledged: 0,
    failures24h: 0,
    lastStartedAt: null,
    lastFailedAt: null,
    consecutiveFailures: 0,
  }
  const read = jsonValue(file)
  if (!read.ok) return stats
  const runs = Array.isArray(read.value.runs) ? read.value.runs : []
  stats.total = runs.length
  const cutoff = now - DAY_MS
  const future = now + 5 * 60_000

  for (const run of runs) {
    if (!run || typeof run !== 'object') continue
    const status = String(run.status || '')
    const at = runTimestamp(run)
    if (status === 'started') stats.started += 1
    else if (status === 'failed') stats.failed += 1
    else if (status === 'occupied') stats.occupied += 1
    else if (status === 'acknowledged') stats.acknowledged += 1

    if (status === 'started' && at !== null && (stats.lastStartedAt === null || at > stats.lastStartedAt)) {
      stats.lastStartedAt = at
    }
    if (status === 'failed') {
      if (at !== null && (stats.lastFailedAt === null || at > stats.lastFailedAt)) stats.lastFailedAt = at
      if (at !== null && at >= cutoff && at <= future) stats.failures24h += 1
    }
  }

  // 记录按时间顺序追加，尾部连续 failed 才算“连续失败”。
  for (let index = runs.length - 1; index >= 0; index -= 1) {
    const run = runs[index]
    if (run && typeof run === 'object' && run.status === 'failed') stats.consecutiveFailures += 1
    else break
  }
  return stats
}

function collectLock(file) {
  const result = { present: false, alive: false, pid: null }
  if (typeof file !== 'string' || !file || !exists(file)) return result
  result.present = true
  let text = ''
  try {
    text = readText(file, 4096).trim()
  } catch {
    return result
  }
  if (!text) return result
  let pid = Number.NaN
  try {
    const parsed = JSON.parse(text)
    if (typeof parsed === 'number') pid = Number(parsed)
    else if (parsed && typeof parsed === 'object') pid = Number(parsed.pid ?? parsed.PID)
  } catch {
    pid = Number(text.split(/\s+/)[0])
  }
  if (Number.isSafeInteger(pid) && pid > 0) {
    result.pid = pid
    result.alive = isPidAlive(pid)
  }
  return result
}

function collectWatch(file) {
  const result = {
    status: '',
    phase: '',
    lastError: '',
    lastErrorCode: '',
    updatedAt: null,
    recovery: null,
    switchFailure: null,
  }
  const read = jsonValue(file)
  if (!read.ok) return result
  const state = read.value
  result.status = typeof state.status === 'string' ? state.status.slice(0, 40) : ''
  result.phase = typeof state.phase === 'string' ? state.phase.slice(0, 40) : ''
  result.lastError = compact(state.lastError, 160)
  result.lastErrorCode = typeof state.lastErrorCode === 'string' ? state.lastErrorCode.slice(0, 60) : ''
  result.updatedAt = parseTime(state.updatedAt)
  const recovery = state.recovery && typeof state.recovery === 'object' ? state.recovery : null
  if (recovery) {
    result.recovery = {
      action: typeof recovery.action === 'string' ? recovery.action.slice(0, 40) : '',
      message: compact(recovery.message, 160),
    }
  }
  const diagnostic = state.lastSwitchDiagnostic && typeof state.lastSwitchDiagnostic === 'object' ? state.lastSwitchDiagnostic : null
  if (diagnostic) {
    const selection = diagnostic.selection && typeof diagnostic.selection === 'object' ? diagnostic.selection : {}
    result.switchFailure = {
      at: diagnostic.at || '',
      tool: typeof diagnostic.tool === 'string' ? diagnostic.tool.slice(0, 40) : '',
      stage: typeof diagnostic.stage === 'string' ? diagnostic.stage.slice(0, 60) : '',
      reasonCode: typeof diagnostic.reasonCode === 'string' ? diagnostic.reasonCode.slice(0, 60) : '',
      changed: diagnostic.changed === true,
      ambiguous: selection.ambiguous === true,
      candidateCount: Number(selection.candidateCount) || 0,
    }
  }
  return result
}

/** 1.5.0 新增的真实播放时长账本 state/video-usage.json。 */
function collectVideoUsage(file, now) {
  const result = { present: false, todaySeconds: 0, lastDate: '', active: false, days: 0 }
  const read = jsonValue(file)
  if (!read.ok) return result
  const value = read.value
  if (!value || typeof value !== 'object' || value.version !== 1 || !value.days || typeof value.days !== 'object') return result
  result.present = true
  result.active = Boolean(value.active)
  const today = dateInShanghai(now)
  const dates = Object.keys(value.days)
  result.days = dates.length
  if (dates.length) {
    dates.sort()
    result.lastDate = dates.at(-1)
  }
  const todaySeconds = Number(value.days[today])
  result.todaySeconds = Number.isFinite(todaySeconds) && todaySeconds > 0 ? Math.round(todaySeconds * 10) / 10 : 0
  return result
}

function collectUsage(dir, now) {
  const result = { latestDate: '', gapDays: null, requests3d: 0, nullTokens3d: 0 }
  if (typeof dir !== 'string' || !dir) return result
  let names = []
  try {
    names = fs.readdirSync(dir)
  } catch {
    return result
  }
  const files = []
  for (const name of names) {
    const match = /^(\d{4}-\d{2}-\d{2})\.jsonl$/.exec(name)
    if (match) files.push({ date: match[1], file: path.join(dir, name) })
  }
  if (!files.length) return result
  files.sort((left, right) => (left.date < right.date ? 1 : left.date > right.date ? -1 : 0))

  const today = dateInShanghai(now)
  const cutoff = dateInShanghai(now - 2 * DAY_MS)
  result.latestDate = files[0].date
  result.gapDays = Math.max(0, dayDiff(files[0].date, today))

  for (const item of files) {
    if (item.date < cutoff || item.date > today) continue
    let text = ''
    try {
      text = readText(item.file, USAGE_MAX_BYTES)
    } catch {
      continue
    }
    for (const line of text.split(/\r?\n/)) {
      if (!line.trim()) continue
      if (result.requests3d >= USAGE_MAX_LINES) break
      let record = null
      try {
        record = JSON.parse(line)
      } catch {
        continue
      }
      if (!record || typeof record !== 'object') continue
      result.requests3d += 1
      const usage = record.usage && typeof record.usage === 'object' ? record.usage : {}
      const tokens = [usage.promptTokens, usage.completionTokens, usage.totalTokens]
      if (tokens.every((value) => value === null || value === undefined)) result.nullTokens3d += 1
    }
  }
  return result
}

function collectPersona(file, now) {
  const result = {
    present: false,
    error: '',
    interests: 0,
    neutral: 0,
    lastUpdatedAt: null,
    stalledDays: null,
  }
  const read = readJsonState(file)
  if (!read.ok) {
    if (typeof file === 'string' && file && exists(file)) result.error = compact(read.error || '人格状态无法解析', 120)
    return result
  }
  const state = read.value
  if (!state || typeof state !== 'object' || Array.isArray(state)) return result
  result.present = true
  const interests = Array.isArray(state.interests) ? state.interests : []
  let neutral = 0
  let lastUpdatedAt = null
  for (const item of interests) {
    if (!item || typeof item !== 'object') continue
    if (item.signal === 'neutral') neutral += 1
    const at = Number(item.updatedAt)
    if (Number.isFinite(at) && at > 0 && (lastUpdatedAt === null || at > lastUpdatedAt)) lastUpdatedAt = at
  }
  result.interests = interests.length
  result.neutral = neutral
  result.lastUpdatedAt = lastUpdatedAt
  if (lastUpdatedAt !== null) result.stalledDays = Math.max(0, Math.floor((now - lastUpdatedAt) / DAY_MS))
  return result
}

function collectReports(dir, now) {
  const result = { latestDate: '', missingToday: true }
  if (typeof dir !== 'string' || !dir) return result
  let names = []
  try {
    names = fs.readdirSync(dir)
  } catch {
    return result
  }
  for (const name of names) {
    const match = /^(\d{4}-\d{2}-\d{2})\.md$/.exec(name)
    if (match && match[1] > result.latestDate) result.latestDate = match[1]
  }
  result.missingToday = !names.includes(`${dateInShanghai(now)}.md`)
  return result
}

function collectPolicy(videoPolicyFile, schedulePolicyFile) {
  const video = jsonValue(videoPolicyFile)
  const windows = video.ok && Array.isArray(video.value.windows) ? video.value.windows.length : 0
  const schedule = jsonValue(schedulePolicyFile)
  const enabled = schedule.ok && schedule.value.enabled === true
  return { windows, enabled, windowLimit: WINDOW_LIMIT, overLimit: windows > WINDOW_LIMIT }
}

/**
 * 采集一次健康快照。只读，不修改伪人插件状态。
 * @param {{douyin?: object, config?: object, now?: number}} options
 */
export function collectHealth({ douyin, douyinPlugin, config, now = Date.now() } = {}) {
  const current = Number.isFinite(Number(now)) ? Number(now) : Date.now()
  const input = douyin && typeof douyin === 'object' ? douyin : {}
  const opsConfig = config && config.ops && typeof config.ops === 'object' ? config.ops : {}
  const failureThreshold = clampInt(opsConfig.failureAlertThreshold, 1, 20, 2)

  const schedule = collectSchedule(input.scheduleRunsPath, current)
  const watch = collectWatch(input.watchStatePath)
  const lock = collectLock(input.watchLoopLockPath)
  const usage = collectUsage(input.usageDir, current)
  const videoUsage = collectVideoUsage(input.videoUsagePath, current)
  const persona = collectPersona(input.personaStatePath, current)
  const reports = collectReports(input.reportsDir, current)
  const policy = collectPolicy(input.videoPolicyPath, input.schedulePolicyPath)

  const memoryDbPath = typeof config?.memoryDbPath === 'string' && config.memoryDbPath.trim()
    ? config.memoryDbPath.trim()
    : input.memoryDbPath
  const dbPresent = typeof memoryDbPath === 'string' && memoryDbPath ? exists(memoryDbPath) : false
  const memory = dbPresent ? memoryHealth({ dbPath: memoryDbPath }) : { ok: false, path: '', entries: 0, error: '共用记忆库还没生成，先启动一次伪人插件。' }
  const memoryStat = {
    ok: Boolean(memory.ok),
    entries: Number(memory.entries) || 0,
  }
  if (!memory.ok && memory.error) memoryStat.error = compact(memory.error, 120)

  const checks = []
  const available = input.available !== false
  if (!available) {
    pushCheck(checks, 'douyin-runtime', 'warn', '没找到伪人插件的运行位置',
      compact(input.locationError || input.locationFile || '运行位置记录不可用', 160),
      '先启动一次伪人插件；换过安装目录就重新启动让它写回运行位置。')
  } else {
    pushCheck(checks, 'douyin-runtime', 'ok', '已找到伪人插件运行位置', compact(input.stateDir, 160))
  }

  // 版本兼容：未安装（Linux 常见）不报警，其余按 compat 判定给提醒。
  const pluginInfo = douyinPlugin && typeof douyinPlugin === 'object' ? douyinPlugin : {}
  const compat = assessDouyinVersion(pluginInfo.version)
  if (compat.level === 'missing') {
    pushCheck(checks, 'douyin-version', 'ok', '未安装伪人插件（可选）', compat.note)
  } else {
    pushCheck(checks, 'douyin-version', compatibilityCheckStatus(compat.level),
      `伪人插件 ${compat.version}`, compat.note,
      compat.level === 'ok' ? '' : '按提示升级；先跑 scripts/douyin-compat.mjs 看兼容报告。')
  }

  if (policy.overLimit) {
    pushCheck(checks, 'policy-over-limit', 'critical',
      `视频时段 ${policy.windows} 个，超过上限 ${WINDOW_LIMIT}`,
      `windows=${policy.windows}, limit=${WINDOW_LIMIT}`,
      '去伪人插件设置里删到 16 个以内，否则 1.5.0 会拒绝启动自主观看。')
  } else {
    pushCheck(checks, 'policy-over-limit', 'ok', `视频时段 ${policy.windows} 个，未超上限`, `windows=${policy.windows}`)
  }

  if (!policy.enabled) {
    pushCheck(checks, 'policy-disabled', 'warn', '自主观看的定时开关是关的',
      'watch-schedule-policy.enabled=false',
      '需要自动观看时到伪人插件里打开定时娱乐。')
  } else {
    pushCheck(checks, 'policy-disabled', 'ok', '自主观看定时开关已打开')
  }

  const criticalFailures = schedule.consecutiveFailures >= 3 || schedule.failures24h >= failureThreshold * 2
  const warnFailures = schedule.consecutiveFailures >= 2 || schedule.failures24h >= failureThreshold
  if (criticalFailures || warnFailures) {
    const summary = schedule.consecutiveFailures >= 2
      ? `定时任务连续失败 ${schedule.consecutiveFailures} 次`
      : `近 24 小时定时任务失败 ${schedule.failures24h} 次`
    pushCheck(checks, 'schedule-failures', criticalFailures ? 'critical' : 'warn', summary,
      `runs=${schedule.total}, failed24h=${schedule.failures24h}, consecutive=${schedule.consecutiveFailures}, threshold=${failureThreshold}`,
      '看 watch-state 的 lastError 和伪人插件日志，处理后再启动下一轮，别连续重试。')
  } else {
    pushCheck(checks, 'schedule-failures', 'ok', `定时任务正常（近 24h 失败 ${schedule.failures24h} 次）`,
      `runs=${schedule.total}, failed24h=${schedule.failures24h}`)
  }

  if (!lock.present) {
    pushCheck(checks, 'lock-stale', 'ok', '没有残留的观看锁')
  } else if (lock.alive) {
    pushCheck(checks, 'lock-stale', 'ok', `观看锁进程 ${lock.pid} 仍在运行`, `pid=${lock.pid}`)
  } else {
    pushCheck(checks, 'lock-stale', 'warn', 'watch-loop.lock 还在，但进程已经不在了',
      lock.pid ? `pid=${lock.pid} 已退出` : 'pid 无法解析',
      '确认没有观看进程后清理 state/watch-loop.lock，再启动一轮观看。')
  }

  if (watch.status === 'failed') {
    pushCheck(checks, 'watch-failed', 'warn', '最近一轮自主观看失败了',
      watch.lastError || 'watch-state.status=failed',
      '按 lastError 处理后再启动一轮，不要自动重试轰炸。')
  } else {
    pushCheck(checks, 'watch-failed', 'ok', watch.status ? `观看状态：${watch.status}` : '没有观看状态记录')
  }

  // 1.5.0：观看可能停在 needs_user（需人工处理/验证），不再一律算 failed。
  if (watch.status === 'needs_user') {
    const verify = watch.recovery && watch.recovery.action === 'verify'
    pushCheck(checks, 'watch-needs-user', 'warn',
      verify ? '自主观看停在人工验证，完成后会自动恢复' : '自主观看停在「需要人工处理」',
      [watch.lastError, watch.lastErrorCode ? `code=${watch.lastErrorCode}` : '', watch.recovery ? `recovery=${watch.recovery.action}` : ''].filter(Boolean).join('｜'),
      verify
        ? '去专用浏览器完成登录/验证码，验证完成且仍在允许时段会自动恢复。'
        : '看 watch-state 的 lastError；处理后在设置页点「开始自主观看」，或等下一时段自动开一轮。')
  } else {
    pushCheck(checks, 'watch-needs-user', 'ok', '没有待人工处理的观看暂停')
  }

  // 1.5.0 的换片诊断：推荐流撞到直播卡片时会安全停下，不重复点。
  if (watch.switchFailure && watch.switchFailure.reasonCode) {
    const liveSwitch = watch.switchFailure.reasonCode === 'switch-not-confirmed'
    pushCheck(checks, 'watch-switch', 'warn',
      liveSwitch ? '最近一次换片未确认（推荐流可能是直播卡片）' : `最近一次换片异常：${watch.switchFailure.reasonCode}`,
      `reasonCode=${watch.switchFailure.reasonCode}, tool=${watch.switchFailure.tool}, stage=${watch.switchFailure.stage}, candidates=${watch.switchFailure.candidateCount}, ambiguous=${watch.switchFailure.ambiguous}`,
      '1.5.0 对直播卡只做安全跳过、不重复点；等下一时段或手动开始一轮，别连点重试。')
  } else {
    pushCheck(checks, 'watch-switch', 'ok', '没有换片失败记录')
  }

  // 1.5.0 新增的真实播放时长账本（state/video-usage.json）。
  if (!videoUsage.present) {
    pushCheck(checks, 'usage-video-ledger', 'warn', '还没有 1.5.0 的真实播放时长账本',
      compact(input.videoUsagePath || 'state/video-usage.json', 160),
      '等一轮自主观看真正跑起来；一直缺失说明观看没开始。')
  } else {
    pushCheck(checks, 'usage-video-ledger', 'ok',
      videoUsage.todaySeconds > 0
        ? `今天已播放 ${videoUsage.todaySeconds} 秒（账本 ${videoUsage.lastDate}）`
        : `播放账本存在，今天还没播放（最近 ${videoUsage.lastDate || '无'}）`,
      `days=${videoUsage.days}, active=${videoUsage.active}`)
  }

  if (usage.requests3d > 0) {
    const ratio = usage.nullTokens3d / usage.requests3d
    if (ratio > 0.2) {
      pushCheck(checks, 'token-gap', 'warn', `近 3 天 ${Math.round(ratio * 1000) / 10}% 的观看请求没有 token 用量`,
        `null=${usage.nullTokens3d}/${usage.requests3d}`,
        '确认模型用量回调是否正常；长期为空说明 usage 统计失效。')
    } else {
      pushCheck(checks, 'token-gap', 'ok', `近 3 天 token 用量正常（${usage.requests3d} 次请求）`,
        `null=${usage.nullTokens3d}/${usage.requests3d}`)
    }
  } else {
    pushCheck(checks, 'token-gap', 'ok', '近 3 天没有观看请求，跳过 token 统计')
  }

  if (!persona.present) {
    pushCheck(checks, 'interest-stalled', 'ok', '还没有人格学习状态（伪人插件还没跑过观看）',
      persona.error || '')
  } else if (persona.interests === 0) {
    pushCheck(checks, 'interest-stalled', 'warn', '兴趣卡是空的',
      'interests=0',
      '让伪人插件跑一轮自主观看，生成自己的兴趣记录。')
  } else if (persona.stalledDays !== null && persona.stalledDays > 14) {
    pushCheck(checks, 'interest-stalled', 'critical', `兴趣已经 ${persona.stalledDays} 天没更新`,
      `lastUpdatedAt=${formatShanghaiTime(persona.lastUpdatedAt)}, interests=${persona.interests}`,
      '检查伪人插件的观看任务是否还在正常跑。')
  } else if ((persona.stalledDays !== null && persona.stalledDays > 7) || persona.neutral === persona.interests) {
    const summary = persona.neutral === persona.interests
      ? `兴趣卡 ${persona.interests} 张全是待观察`
      : `兴趣已经 ${persona.stalledDays} 天没更新`
    pushCheck(checks, 'interest-stalled', 'warn', summary,
      `interests=${persona.interests}, neutral=${persona.neutral}, stalledDays=${persona.stalledDays}`,
      '多看几轮再观察；一直待观察说明证据不足或观察没跑起来。')
  } else {
    const stalled = persona.stalledDays === 0 ? '今天更新过' : `${persona.stalledDays} 天前更新`
    pushCheck(checks, 'interest-stalled', 'ok', `兴趣 ${persona.interests} 张，${stalled}`,
      `neutral=${persona.neutral}`)
  }

  const shanghaiHour = hourInShanghai(current)
  const today = dateInShanghai(current)
  if (reports.missingToday && shanghaiHour >= 22) {
    pushCheck(checks, 'report-missing', 'warn', `今天（${today}）的视频日报还没生成`,
      `latest=${reports.latestDate || '无'}, now=${shanghaiHour}点`,
      '22 点后仍没有日报，检查伪人插件的日报任务是否还在跑。')
  } else {
    pushCheck(checks, 'report-missing', 'ok',
      reports.missingToday ? `今天日报还没生成（${shanghaiHour}点，未到 22 点）` : `日报已生成（最新 ${reports.latestDate}）`,
      `latest=${reports.latestDate || '无'}`)
  }

  if (!memoryDbPath) {
    pushCheck(checks, 'memory-unreadable', 'ok', '没有配置共用记忆库路径')
  } else if (!dbPresent) {
    pushCheck(checks, 'memory-unreadable', 'ok', '共用记忆库还没生成（伪人插件没运行过）',
      compact(memoryDbPath, 160))
  } else if (!memory.ok) {
    pushCheck(checks, 'memory-unreadable', 'warn', '共用记忆库打不开', memory.error || '',
      '检查 shared.sqlite 是否损坏或被占用；必要时让伪人插件重建。')
  } else {
    pushCheck(checks, 'memory-unreadable', 'ok', `共用记忆库 ${memory.entries} 条`, compact(memory.path, 160))
  }

  let status = 'ok'
  for (const check of checks) {
    if ((SEVERITY[check.status] || 0) > (SEVERITY[status] || 0)) status = check.status
  }

  return {
    status,
    generatedAt: current,
    checks,
    stats: {
      schedule,
      watch,
      lock,
      usage,
      videoUsage,
      persona,
      reports,
      policy,
      memory: memoryStat,
      douyin: { version: compat.version, level: compat.level },
    },
  }
}

/** 把健康快照格式化成 ≤1200 字的短文本（QQ / 工具输出用）。 */
export function formatHealth(health) {
  if (!health || typeof health !== 'object' || Array.isArray(health)) {
    return '【伪人插件看门狗】没有可用的健康数据。'
  }
  const checks = Array.isArray(health.checks) ? health.checks : []
  const status = ['ok', 'warn', 'critical'].includes(health.status) ? health.status : 'ok'
  const label = { ok: '正常', warn: '注意', critical: '严重' }[status]
  const problems = checks.filter((check) => check && check.status !== 'ok')
  const okCount = checks.length - problems.length
  const stats = health.stats && typeof health.stats === 'object' ? health.stats : {}
  const schedule = stats.schedule || {}
  const lock = stats.lock || {}
  const memory = stats.memory || {}
  const policy = stats.policy || {}
  const reports = stats.reports || {}
  const watch = stats.watch || {}
  const videoUsage = stats.videoUsage || {}
  const douyin = stats.douyin || {}

  const lines = [`【伪人插件看门狗】${label}（${status}）· ${formatShanghaiTime(health.generatedAt)}`]
  for (const check of problems.slice(0, 8)) {
    const summary = compact(check.summary, 80)
    const fix = compact(check.fix, 80)
    lines.push(`- [${check.status}] ${summary}${fix ? ` → ${fix}` : ''}`)
  }
  if (problems.length > 8) lines.push(`- …还有 ${problems.length - 8} 项未列出`)
  lines.push(
    `统计：通过 ${okCount}/${checks.length} 项 · 时段 ${Number(policy.windows) || 0}/${WINDOW_LIMIT}`
    + ` · 伪人插件 ${douyin.version || '未安装'}`
    + ` · 任务近24h失败 ${Number(schedule.failures24h) || 0}`
    + ` · 观看 ${watch.status || '无'}${Number(videoUsage.todaySeconds) > 0 ? `（今日 ${videoUsage.todaySeconds} 秒）` : ''}`
    + ` · 锁 ${lock.present ? (lock.alive ? '占用中' : '残留') : '无'}`
    + ` · 记忆 ${memory.ok ? `${Number(memory.entries) || 0} 条` : '打不开'}`
    + ` · 日报 ${reports.latestDate || '无'}`,
  )

  let text = lines.join('\n')
  if (text.length > HEALTH_TEXT_MAX) text = `${text.slice(0, HEALTH_TEXT_MAX - 1)}…`
  return text
}

/** 快照文件路径：<dataDir>/ops/health.json */
export function healthSnapshotPath(dataDir) {
  const dir = typeof dataDir === 'string' ? dataDir.trim() : ''
  if (!dir) return ''
  return path.join(dir, 'ops', 'health.json')
}

/**
 * 读取上次快照（只看 24 小时内、时间不在未来的）。
 * -> { ok, ageMs, health } | { ok:false, error }
 */
export function readLastHealth(dataDir, now = Date.now()) {
  const file = healthSnapshotPath(dataDir)
  if (!file) return { ok: false, error: '没有看门狗数据目录。' }
  const read = readJsonState(file)
  if (!read.ok) {
    return { ok: false, error: exists(file) ? '看门狗快照无法解析，已忽略。' : '还没有看门狗快照。' }
  }
  const health = read.value
  const valid = health
    && typeof health === 'object'
    && !Array.isArray(health)
    && Number.isFinite(Number(health.generatedAt))
    && Array.isArray(health.checks)
    && ['ok', 'warn', 'critical'].includes(health.status)
  if (!valid) return { ok: false, error: '看门狗快照格式不对，已忽略。' }
  const ageMs = Number(now) - Number(health.generatedAt)
  if (!Number.isFinite(ageMs) || ageMs < 0) return { ok: false, error: '看门狗快照时间异常，已忽略。' }
  if (ageMs > SNAPSHOT_MAX_AGE_MS) return { ok: false, error: '看门狗快照超过 24 小时，已过期。' }
  return { ok: true, ageMs, health }
}

/** 原子写快照；失败只返回 error，不抛。 */
export function writeLastHealth(dataDir, health) {
  const file = healthSnapshotPath(dataDir)
  if (!file) return { ok: false, error: '没有看门狗数据目录。' }
  if (!health || typeof health !== 'object' || Array.isArray(health)) {
    return { ok: false, error: '健康数据必须是对象。' }
  }
  try {
    writeJsonAtomic(file, health)
    return { ok: true, path: file }
  } catch (error) {
    return { ok: false, error: `看门狗快照写入失败：${compact(formatError(error), 100)}` }
  }
}
