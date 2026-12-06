#!/usr/bin/env node
/**
 * 伪人插件兼容与升级报告（只读，不改任何文件）。
 *
 * 用法：
 *   node scripts/douyin-compat.mjs            # 人看的中文报告
 *   node scripts/douyin-compat.mjs --json     # 机器可读
 *
 * 检查：已安装版本、兼容判定、运行位置、state 关键文件/字段、记忆库可读性。
 * 升级前阻塞检查用 check-douyin-upgrade.mjs；1.5.0 升级后专项验收用 verify-douyin-1.5.0.mjs。
 */
import path from 'node:path'
import { detectDouyin, dshHome } from '../lib/paths.mjs'
import { assessDouyinVersion } from '../lib/compat.mjs'
import { exists, readJson } from '../lib/util.mjs'
import { memoryHealth } from '../lib/memory.mjs'

const JSON_OUT = process.argv.includes('--json')
const douyin = detectDouyin()

/** 从 DSH profile 的 node_modules 里读已安装版本（Linux / Windows 通用）。 */
function installedVersion(name) {
  const profileDir = String(process.env.DSH_PROFILE_DIR || '').trim()
  const profile = String(process.env.DSH_PROFILE || 'desktop').trim() || 'desktop'
  const candidates = []
  if (profileDir) candidates.push(path.join(profileDir, 'node_modules', name, 'package.json'))
  candidates.push(path.join(dshHome(), 'profiles', profile, 'node_modules', name, 'package.json'))
  for (const file of candidates) {
    if (!exists(file)) continue
    const pkg = readJson(file, null)
    if (pkg && pkg.version) return String(pkg.version)
  }
  return ''
}

const version = installedVersion('dsh-douyin-browser-local')
const compat = assessDouyinVersion(version)

const files = []
function probe(name, file, detail = '') {
  const present = Boolean(file) && exists(file)
  files.push({ name, path: file || '', exists: present, detail })
  return present
}

const stateDir = douyin.stateDir || ''
const policyFile = douyin.videoPolicyPath || path.join(stateDir, 'video-policy.json')
const schedulePolicyFile = douyin.schedulePolicyPath || path.join(stateDir, 'watch-schedule-policy.json')
const watchStateFile = douyin.watchStatePath || path.join(stateDir, 'watch-state.json')
const runsFile = douyin.scheduleRunsPath || path.join(stateDir, 'watch-schedule-runs.json')
const usageFile = douyin.usageDir ? path.join(douyin.usageDir, 'usage.json') : path.join(stateDir, 'usage', 'usage.json')
const videoUsageFile = douyin.videoUsagePath || path.join(stateDir, 'video-usage.json')

const checks = []
function check(name, ok, detail = '') { checks.push({ name, ok: Boolean(ok), detail }) }

check('运行位置记录', Boolean(douyin.available), douyin.locationError || douyin.locationFile || '')
check('state 目录', probe('state 目录', stateDir, '伪人插件数据目录'))
check('video-policy.json', probe('video-policy.json', policyFile))
check('watch-schedule-policy.json', probe('watch-schedule-policy.json', schedulePolicyFile))
check('watch-state.json', probe('watch-state.json', watchStateFile))
check('watch-schedule-runs.json', probe('watch-schedule-runs.json', runsFile))
check('usage.json', probe('usage.json', usageFile), '1.4.7+ 共用额度')
check('video-usage.json', probe('video-usage.json', videoUsageFile), '1.5.0+')

const policy = readJson(policyFile, null)
const windows = policy && Array.isArray(policy.windows) ? policy.windows.length : 0
check('时段数 ≤ 16', windows === 0 || windows <= 16, `windows=${windows}`)
const watch = readJson(watchStateFile, null)
check('观看状态可读', Boolean(watch), watch ? `status=${watch.status || ''}` : '文件缺失')
const videoUsage = readJson(videoUsageFile, null)
if (compat.level !== 'too-old' && compat.level !== 'missing') {
  check('1.5.0 播放账本存在', Boolean(videoUsage), videoUsage ? '已生成' : '还没生成（跑一轮后出现）')
}

const memory = memoryHealth({ dbPath: douyin.memoryDbPath })
check('共用记忆库可读', memory.ok, memory.ok ? `${memory.entries} 条` : String(memory.error || ''))

const advice = []
if (compat.level === 'too-old') advice.push('先跑 node scripts/check-douyin-upgrade.mjs 检查阻塞项，再升级到 1.5.0+。')
if (compat.level === 'unsupported') advice.push('伪人插件是 2.x 契约，本插件未适配；先看 persona_health，出问题回滚或等插件更新。')
if (compat.level === 'untested') advice.push('版本未实测，按 1.x 契约读取；异常时用本报告和 persona_health 对照。')
if (compat.level === 'missing') advice.push('未装伪人插件：QQ 通道、记忆契约、中枢/桥/小镇互通仍可用；抖音侧数据不可用（Linux 属预期）。')
advice.push('升级前：node scripts/check-douyin-upgrade.mjs；升级后：node scripts/verify-douyin-1.5.0.mjs 或本脚本复查。')

const report = {
  ok: true,
  generatedAt: Date.now(),
  installedVersion: version || '(未安装)',
  compatibility: compat,
  runtime: {
    available: Boolean(douyin.available),
    locationFile: douyin.locationFile || '',
    stateDir,
    memoryDbPath: douyin.memoryDbPath || '',
    error: douyin.locationError || '',
  },
  files,
  checks,
  advice,
}

if (JSON_OUT) {
  console.log(JSON.stringify(report, null, 2))
  process.exit(0)
}

console.log(`【伪人插件兼容报告】${new Date().toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' })}`)
console.log(`安装版本：${report.installedVersion}（兼容判定：${compat.level}）`)
console.log(`说明：${compat.note}`)
console.log(`运行位置：${douyin.available ? stateDir : '未找到（' + (douyin.locationError || '无记录') + '）'}`)
console.log('文件检查：')
for (const item of files) console.log(`  ${item.exists ? '✓' : '✗'} ${item.name}${item.detail ? ' — ' + item.detail : ''}`)
console.log('关键项：')
for (const item of checks) console.log(`  ${item.ok ? '✓' : '✗'} ${item.name}${item.detail ? ' — ' + item.detail : ''}`)
const failed = checks.filter((item) => !item.ok)
console.log(`结论：${failed.length ? failed.length + ' 项未通过，先处理再升级/继续' : '检查通过'}`)
console.log('建议：')
for (const line of advice) console.log(`  - ${line}`)
// 只读报告：退出码恒为 0；阻塞判断交给 check-douyin-upgrade.mjs。
process.exit(0)
