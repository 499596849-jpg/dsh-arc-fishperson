#!/usr/bin/env node
/**
 * 伪人插件升级兼容检查（1.4.x → 1.5.x）。
 *
 * 用途：在升级 dsh-douyin-browser-local 到 1.5.0 之前，检查本机 state 是否会被
 * 新版本拒绝启动。旧版上限 32 段、1.5.0 收回到 16 段，
 * 超过 16 段会让 policy() 抛错，观看和设置页一起坏。
 *
 * 用法：
 *   node scripts/check-douyin-upgrade.mjs            # 只检查，退出码 1 = 有阻塞项
 *   node scripts/check-douyin-upgrade.mjs --proposal # 生成合并提议 *_proposed.json（不改原文件）
 *   node scripts/check-douyin-upgrade.mjs --apply    # 备份原文件后，把时段合并写回 video-policy.json
 *
 * 默认只读；--proposal 只多写一个提议文件；--apply 才会改 video-policy.json（先自动备份）。
 */
import fs from 'node:fs'
import path from 'node:path'
import { detectDouyin, personaDataDir } from '../lib/paths.mjs'
import { readJson, dateInShanghai, exists, writeJsonAtomic } from '../lib/util.mjs'

const PROPOSAL = process.argv.includes('--proposal')
const APPLY = process.argv.includes('--apply')
const WINDOW_LIMIT = 16
const douyin = detectDouyin()

const checks = []
const blocking = []

function check(id, level, summary, detail = '') {
  checks.push({ id, level, summary, detail })
  if (level === 'blocking') blocking.push(id)
}

function parseWindow(value) {
  const match = /^(\d{2}):(\d{2})-(\d{2}):(\d{2})$/.exec(String(value || ''))
  if (!match) return null
  const [sh, sm, eh, em] = match.slice(1).map(Number)
  if (sh > 23 || eh > 24 || sm > 59 || em > 59 || (eh === 24 && em !== 0)) return null
  const start = sh * 60 + sm
  let end = eh * 60 + em
  if (start === end) return null
  if (end < start) end += 1440
  return { start, end, label: value }
}

function proposeWindows(windows) {
  const parsed = windows.map(parseWindow)
  if (parsed.some((item) => !item)) return { windows: [], note: '有无法解析的时段，先手工修格式。' }
  const sorted = parsed.slice().sort((a, b) => a.start - b.start)
  for (const gapMinutes of [0, 1, 2, 3, 5, 10, 15, 30, 60, 120]) {
    const merged = []
    for (const item of sorted) {
      const previous = merged.at(-1)
      if (previous && item.start - previous.end <= gapMinutes) previous.end = Math.max(previous.end, item.end)
      else merged.push({ start: item.start, end: item.end })
    }
    if (merged.length <= WINDOW_LIMIT) {
      return {
        windows: merged.map(({ start, end }) => {
          // 跨午夜时 end>1440，转成 HH:MM（最多 24:00）
          const startText = `${String(Math.floor(start / 60)).padStart(2, '0')}:${String(start % 60).padStart(2, '0')}`
          const endHour = Math.floor((end - 1) / 60)
          const endText = endHour >= 24 ? '24:00' : `${String(Math.floor(end / 60)).padStart(2, '0')}:${String(end % 60).padStart(2, '0')}`
          return `${startText}-${endText}`
        }),
        note: gapMinutes === 0 ? '只合并重叠时段。' : `把相邻间隔 ≤${gapMinutes} 分钟的时段合并成连续块。`,
      }
    }
  }
  return { windows: [], note: '无法自动合并到 16 段以内，请手工调整。' }
}

/* 1. 位置 */
if (!douyin.available) {
  check('location', 'blocking', '找不到伪人插件的运行位置记录。', `${douyin.locationFile}：${douyin.locationError}`)
} else {
  check('location', 'ok', '已找到伪人插件运行位置。', `state=${douyin.stateDir}`)
}

/* 2. video-policy */
const policy = exists(douyin.videoPolicyPath) ? readJson(douyin.videoPolicyPath, null) : null
if (!policy) {
  check('policy', 'warn', '没有 video-policy.json（新装或还没设置过时段）。', douyin.videoPolicyPath)
} else {
  const windows = Array.isArray(policy.windows) ? policy.windows : []
  const bad = windows.filter((item) => !parseWindow(item))
  if (!windows.length) {
    check('policy-windows', 'blocking', '时段列表为空，1.5.0 会拒绝启动。', '至少保留 1 段。')
  } else if (windows.length > WINDOW_LIMIT) {
    check('policy-windows', 'blocking', `时间段 ${windows.length} 个，超过 1.5.0 的 ${WINDOW_LIMIT} 个上限。`,
      '升级前必须合并；不合并的话 policy() 抛错，观看和设置页一起坏。')
  } else {
    check('policy-windows', 'ok', `时间段 ${windows.length} 个，未超上限。`)
  }
  if (bad.length) check('policy-format', 'blocking', `有 ${bad.length} 段格式不合法。`, bad.slice(0, 5).join('，'))
  if (policy.sessionMinutes !== undefined && policy.dailyMinutes === undefined) {
    check('policy-minutes', 'warn', '旧字段 sessionMinutes 会被 1.5.0 当成「每日总分钟」。',
      `当前 sessionMinutes=${policy.sessionMinutes}；如果本意是单轮时长，升级后要在设置页改成每日额度。`)
  }
  if (policy.dailyRequests === undefined) {
    check('policy-requests', 'warn', '没有 dailyRequests，1.5.0 会默认每日 30 次模型请求。',
      '需要更高额度时在设置里另存。')
  }

  if ((PROPOSAL || APPLY) && windows.length > WINDOW_LIMIT) {
    const proposal = proposeWindows(windows)
    const mergedPolicy = {
      version: 1,
      timeZone: 'Asia/Shanghai',
      enabled: policy.enabled === true,
      windows: proposal.windows,
      dailyMinutes: policy.dailyMinutes !== undefined ? policy.dailyMinutes : (Number(policy.sessionMinutes) * windows.length || 200),
      dailyRequests: policy.dailyRequests !== undefined ? policy.dailyRequests : (Number(readJson(douyin.schedulePolicyPath, null)?.maxRequests) || 100),
    }
    // 提议文件写本插件自己的数据目录，不往伪人插件 state 目录里塞文件。
    const target = path.join(personaDataDir(), 'video-policy-proposed.json')
    if (PROPOSAL) {
      try {
        writeJsonAtomic(target, mergedPolicy)
        check('proposal', 'warn', '已生成时段合并提议（不会自动应用）。', `${target}｜${proposal.note}`)
      } catch (error) {
        check('proposal', 'warn', '提议写入失败。', String((error && error.message) || error))
      }
    }
    if (APPLY) {
      const valid = mergedPolicy.windows.length >= 1 && mergedPolicy.windows.length <= WINDOW_LIMIT && mergedPolicy.windows.every((item) => parseWindow(item))
      if (!valid) {
        check('apply', 'blocking', '自动合并失败：无法产出 1~16 段合法时段。', proposal.note)
      } else {
        const stamp = new Date(Date.now() + 8 * 3600_000).toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15)
        const backup = `${douyin.videoPolicyPath}.bak-${stamp}`
        try {
          fs.copyFileSync(douyin.videoPolicyPath, backup)
          writeJsonAtomic(douyin.videoPolicyPath, mergedPolicy)
          check('apply', 'warn', '已把合并后的时段写回 video-policy.json（原文件已备份）。', `备份：${backup}｜${proposal.note}`)
          // 阻塞项已解除：改写 policy-windows 的结果，避免误报
          const windowsCheck = checks.find((item) => item.id === 'policy-windows')
          if (windowsCheck) {
            windowsCheck.level = 'ok'
            windowsCheck.summary = `时间段已合并为 ${mergedPolicy.windows.length} 个（原 ${windows.length} 个），未超上限。`
            windowsCheck.detail = mergedPolicy.windows.join('，')
          }
          const index = blocking.indexOf('policy-windows')
          if (index >= 0) blocking.splice(index, 1)
        } catch (error) {
          check('apply', 'blocking', '自动合并写入失败，原文件未改。', String((error && error.message) || error))
        }
      }
    }
  }
}

/* 3. 调度与记忆 */
const schedule = exists(douyin.schedulePolicyPath) ? readJson(douyin.schedulePolicyPath, null) : null
if (schedule) {
  check('schedule', schedule.enabled === true ? 'ok' : 'warn', `自动观看开关 enabled=${schedule.enabled === true}。`,
    schedule.maxRequests !== undefined ? `旧 maxRequests=${schedule.maxRequests} 会被 1.5.0 读成 dailyRequests（若 policy 里没有 dailyRequests）。` : '')
} else {
  check('schedule', 'ok', '没有 watch-schedule-policy.json。')
}

if (exists(douyin.memoryDbPath)) {
  check('memory', 'ok', '共用记忆库存在。', douyin.memoryDbPath)
} else {
  check('memory', 'warn', '共用记忆库不存在（还没跑过伪人插件或换机）。', douyin.memoryDbPath)
}

if (exists(douyin.personaCardPath)) {
  check('persona', 'ok', '人格卡存在。', douyin.personaCardPath)
} else {
  check('persona', 'warn', '人格卡不存在。', douyin.personaCardPath)
}

/* 4. 运行环境 */
const nodeMajor = Number(process.versions.node.split('.')[0])
check('node', nodeMajor >= 22 ? 'ok' : 'blocking', `Node ${process.versions.node}。`, nodeMajor >= 22 ? '' : '1.5.0 需要独立 Node 22.13 以上。')

/* 5. 输出 */
console.log(`\n伪人插件升级兼容检查 · ${dateInShanghai()} · 数据目录 ${douyin.stateDir}\n`)
for (const item of checks) {
  const mark = item.level === 'blocking' ? '✗' : item.level === 'warn' ? '!' : '✓'
  console.log(`${mark} [${item.id}] ${item.summary}`)
  if (item.detail) console.log(`    ${item.detail}`)
}
console.log(`\n结论：${blocking.length ? `有 ${blocking.length} 个阻塞项，先处理再升级。` : '没有阻塞项，可以升级。'}\n`)
process.exit(blocking.length ? 1 : 0)
