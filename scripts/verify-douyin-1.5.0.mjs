#!/usr/bin/env node
/**
 * 伪人插件 1.5.0 升级后验收（升级完成后跑一次）。
 *
 * 检查：安装版本、运行位置、时段配置、state 文件、锁、人格、共用记忆、最近观看活动。
 * 只读，不改任何文件。退出码 1 = 有失败项（fail 级）。
 *
 * 用法：node scripts/verify-douyin-1.5.0.mjs
 */
import fs from 'node:fs'
import path from 'node:path'
import { detectDouyin, dshHome, personaDataDir } from '../lib/paths.mjs'
import { readJson, exists, dateInShanghai, isPidAlive } from '../lib/util.mjs'
import { inspectDatabase } from '../lib/memory.mjs'
import { readPersonaCard, summarizePersonaState } from '../lib/persona.mjs'

const checks = []
const fails = []
const warns = []

function check(id, level, summary, detail = '') {
  checks.push({ id, level, summary, detail })
  if (level === 'fail') fails.push(id)
  if (level === 'warn') warns.push(id)
}

function packageVersionCandidates() {
  const home = dshHome()
  const roots = [
    path.join(home, 'profiles', process.env.DSH_PROFILE || 'desktop', 'node_modules'),
    path.join(home, 'profiles', 'desktop', 'node_modules'),
    path.join(home, 'node_modules'),
  ]
  if (process.env.DSH_PROFILE_DIR) roots.unshift(path.join(process.env.DSH_PROFILE_DIR, 'node_modules'))
  return roots.map((root) => path.join(root, 'dsh-douyin-browser-local', 'package.json'))
}

function installedDouyinVersion() {
  for (const file of packageVersionCandidates()) {
    if (!exists(file)) continue
    const pkg = readJson(file, null)
    if (pkg && pkg.version) return { version: String(pkg.version), file }
  }
  return { version: '', file: '' }
}

const douyin = detectDouyin()

/* 1. 版本 */
const installed = installedDouyinVersion()
if (!installed.version) {
  check('plugin-version', 'warn', '没在 DSH profile 的 node_modules 里找到伪人插件版本（独立软件安装可忽略）。')
} else {
  const major = Number(installed.version.split('.')[0])
  const minor = Number(installed.version.split('.')[1] || 0)
  const satisfied = major > 1 || (major === 1 && minor >= 5)
  check('plugin-version', satisfied ? 'ok' : 'fail',
    `伪人插件版本 ${installed.version}${satisfied ? '' : '（需要 1.5.x）'}。`, installed.file)
}

/* 2. 运行位置 */
if (douyin.available) check('runtime', 'ok', '运行位置记录可读。', douyin.stateDir)
else check('runtime', 'fail', '运行位置记录不可读。', `${douyin.locationFile}：${douyin.locationError}`)

/* 3. 时段 */
const policy = exists(douyin.videoPolicyPath) ? readJson(douyin.videoPolicyPath, null) : null
if (!policy) {
  check('policy', 'fail', '没有 video-policy.json。', douyin.videoPolicyPath)
} else {
  const windows = Array.isArray(policy.windows) ? policy.windows : []
  const formatOk = windows.every((item) => /^\d{2}:\d{2}-\d{2}:\d{2}$/.test(String(item || '')))
  if (!windows.length) check('policy-windows', 'fail', '时段列表为空。')
  else if (windows.length > 16) check('policy-windows', 'fail', `时段 ${windows.length} 个，超过 16 上限。`, '跑 check-douyin-upgrade.mjs --apply 或手工合并。')
  else if (!formatOk) check('policy-windows', 'fail', '有时段格式不合法。', windows.join('，'))
  else check('policy-windows', 'ok', `时段 ${windows.length} 个，格式合法。`, windows.join('，'))

  if (policy.dailyMinutes === undefined) check('policy-minutes', 'warn', '没有 dailyMinutes（1.5.0 会按旧 sessionMinutes 换算）。')
  else check('policy-minutes', 'ok', `每日观看 ${policy.dailyMinutes === null ? '不限' : policy.dailyMinutes + ' 分钟'}。`)
  if (policy.dailyRequests === undefined) check('policy-requests', 'warn', '没有 dailyRequests（默认每日 30 次请求）。')
  else check('policy-requests', 'ok', `每日模型请求 ${policy.dailyRequests === null ? '不限' : policy.dailyRequests + ' 次'}。`)
}

/* 4. 运行状态与锁 */
const watchState = exists(douyin.watchStatePath) ? readJson(douyin.watchStatePath, null) : null
if (watchState) {
  const status = String(watchState.status || '')
  const needsUser = status === 'needs_user'
  check('watch-state', status === 'failed' || needsUser ? 'warn' : 'ok',
    `最近观看状态：${status || '未知'}${needsUser ? '（需人工处理）' : ''}。`,
    watchState.lastError ? String(watchState.lastError).slice(0, 160) : '')
  if (needsUser) {
    const verify = watchState.recovery && watchState.recovery.action === 'verify'
    check('watch-needs-user', 'warn',
      verify ? '停在人工验证，完成后会自动恢复。' : '停在需人工处理，等下一时段或手动开始一轮。',
      watchState.recovery ? `recovery=${watchState.recovery.action}` : '没有 recovery 字段')
  }
  const diagnostic = watchState.lastSwitchDiagnostic
  if (diagnostic && typeof diagnostic === 'object' && diagnostic.reasonCode) {
    check('watch-switch', 'warn', `最近一次换片诊断：${diagnostic.reasonCode}。`,
      `tool=${diagnostic.tool || ''}, stage=${diagnostic.stage || ''}, ambiguous=${diagnostic.selection?.ambiguous === true}`)
  } else {
    check('watch-switch', 'ok', '没有换片失败诊断。')
  }
} else {
  check('watch-state', 'warn', '还没有 watch-state.json（升级后可能还没跑过一轮）。')
}

const lock = exists(douyin.watchLoopLockPath) ? readJson(douyin.watchLoopLockPath, null) : null
if (lock) {
  const alive = isPidAlive(lock.pid)
  check('watch-lock', alive ? 'ok' : 'warn', alive ? `观看进程在运行（pid ${lock.pid}）。` : `残留观看锁（pid ${lock.pid} 不在），1.5.0 会自动归档但先记一笔。`)
} else {
  check('watch-lock', 'ok', '没有观看锁残留。')
}

/* 5. 今日用量 */
const today = dateInShanghai()
const usageFile = path.join(douyin.usageDir, `${today}.jsonl`)
const yesterday = dateInShanghai(Date.now() - 86_400_000)
const yesterdayFile = path.join(douyin.usageDir, `${yesterday}.jsonl`)
const latestUsage = exists(usageFile) ? usageFile : exists(yesterdayFile) ? yesterdayFile : ''
if (latestUsage) {
  const lines = fs.readFileSync(latestUsage, 'utf8').split(/\r?\n/).filter(Boolean).length
  check('usage', 'ok', `用量账本有记录（${path.basename(latestUsage)}，${lines} 行）。`)
} else {
  check('usage', 'warn', '近两天没有 usage 记录（可能还没开始观看）。', douyin.usageDir)
}

/* 5b. 1.5.0 真实播放时长账本 */
const videoUsage = exists(douyin.videoUsagePath) ? readJson(douyin.videoUsagePath, null) : null
if (!videoUsage || videoUsage.version !== 1 || !videoUsage.days || typeof videoUsage.days !== 'object') {
  check('video-ledger', 'warn', '还没有 1.5.0 的 video-usage.json（观看还没真正开始）。', douyin.videoUsagePath || '')
} else {
  const todaySeconds = Number(videoUsage.days[today])
  check('video-ledger', 'ok',
    `真实播放账本正常：今天 ${Number.isFinite(todaySeconds) ? Math.round(todaySeconds * 10) / 10 : 0} 秒，共 ${Object.keys(videoUsage.days).length} 天。`,
    `active=${Boolean(videoUsage.active)}`)
}

/* 6. 人格 */
const card = readPersonaCard(douyin.personaCardPath)
check('persona-card', card.exists ? 'ok' : 'fail', card.exists ? `人格卡 ${card.chars} 字。` : '人格卡不存在。', douyin.personaCardPath)
const summary = summarizePersonaState(douyin.personaStatePath)
if (summary.ok) {
  const latest = Number(summary.interests.latestUpdatedAt) || 0
  const stalledDays = latest ? Math.floor((Date.now() - latest) / 86_400_000) : null
  check('persona-interests', stalledDays !== null && stalledDays > 14 ? 'warn' : 'ok',
    `兴趣卡 ${summary.interests.total} 张（待观察 ${summary.interests.neutral}），观察 ${summary.observations} 条。`,
    stalledDays === null ? '' : `兴趣最近更新 ${stalledDays} 天前。`)
} else {
  check('persona-interests', 'warn', '人格状态读不出来。', summary.error)
}

/* 7. 共用记忆 */
const memory = inspectDatabase(douyin.memoryDbPath)
check('memory', memory.ok ? 'ok' : 'warn',
  memory.ok ? `共用记忆 ${memory.entries} 条可读。` : `共用记忆不可读：${memory.error}`,
  memory.ok ? `列 ${memory.schema.columns.length} / kind ${memory.byKind.length} 类` : '')

/* 8. 面板 */
check('panel', 'ok', `数据目录：${douyin.stateDir}`, `记忆：${douyin.memoryDbPath}`)

/* 输出 */
console.log(`\n伪人插件 1.5.0 升级验收 · ${dateInShanghai()} · 上海时间\n`)
for (const item of checks) {
  const mark = item.level === 'fail' ? '✗' : item.level === 'warn' ? '!' : '✓'
  console.log(`${mark} [${item.id}] ${item.summary}`)
  if (item.detail) console.log(`    ${item.detail}`)
}
console.log(`\n结论：${fails.length ? `有 ${fails.length} 个失败项，先处理。` : warns.length ? `通过（${warns.length} 个提醒）。` : '全部通过。'}`)
console.log(fails.length ? '' : '建议再调用一次 persona_health 看门狗做交叉核对。\n')
process.exit(fails.length ? 1 : 0)
