/**
 * 伪人插件 Linux 适配补丁（实验性）。
 *
 * 上游 dsh-douyin-browser-local 的浏览器层写死了 Windows Edge：
 *   - playwright launchPersistentContext 传 channel: 'msedge'
 *   - 浏览器探测只看 Windows Edge 路径
 *   - package.json 里 os: ["win32"] 让 Linux 装不上
 * 本模块只做三件事：去掉 os 限制、把浏览器 channel 改为可配置（Linux 用 Chromium）、
 * 让探测函数在 Linux 找系统 Chromium。不改业务逻辑，打完补丁 Windows 行为不变。
 *
 * 所有补丁都先备份成 <file>.linux-bak，可一键回滚。
 */
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'

export const PATCH_MARKER = 'DOUYIN_BROWSER_EXECUTABLE'
const BACKUP_SUFFIX = '.linux-bak'

const LINUX_BROWSERS = [
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/snap/bin/chromium',
  '/usr/bin/microsoft-edge',
]

const PROBE_ORIGINAL = [
  'export async function probeEdgeInstallation({ env, candidates, exists, readVersion = readEdgeFileVersion } = {}) {',
  '  const file = findEdgeExecutable({ env, candidates, exists });',
  "  if (!file) return { installed: false, version: null, channel: 'msedge' };",
].join('\n')

const PROBE_PATCHED = [
  'function findLinuxBrowser({ env = process.env, exists = existsSync } = {}) {',
  '  const files = [env.DOUYIN_BROWSER_EXECUTABLE, ' + LINUX_BROWSERS.map((item) => `'${item}'`).join(', ') + '].filter(Boolean);',
  '  return files.find(candidate => { try { return exists(candidate); } catch { return false; } }) || \'\';',
  '}',
  'export async function probeEdgeInstallation({ env, candidates, exists, readVersion = readEdgeFileVersion } = {}) {',
  "  if (process.platform !== 'win32') {",
  '    const executable = findLinuxBrowser({ env, exists: exists || existsSync });',
  "    return { installed: Boolean(executable), version: null, channel: 'chromium', executable };",
  '  }',
  '  const file = findEdgeExecutable({ env, candidates, exists });',
  "  if (!file) return { installed: false, version: null, channel: 'msedge' };",
].join('\n')

const CHANNEL_ORIGINAL = "channel: 'msedge', headless:"
const CHANNEL_PATCHED = "...(process.env.DOUYIN_BROWSER_EXECUTABLE ? { executablePath: process.env.DOUYIN_BROWSER_EXECUTABLE } : process.platform === 'win32' ? { channel: 'msedge' } : {}), headless:"

export function defaultDouyinDir({ env = process.env, home = os.homedir() } = {}) {
  const profileDir = String(env.DSH_PROFILE_DIR || '').trim()
  if (profileDir) return path.join(profileDir, 'node_modules', 'dsh-douyin-browser-local')
  const dshHome = String(env.DSH_HOME || '').trim() || path.join(home, '.dsh')
  const profile = String(env.DSH_PROFILE || 'desktop').trim() || 'desktop'
  return path.join(dshHome, 'profiles', profile, 'node_modules', 'dsh-douyin-browser-local')
}

function backupFile(file) {
  const backup = `${file}${BACKUP_SUFFIX}`
  if (!fs.existsSync(backup)) fs.copyFileSync(file, backup)
  return backup
}

/** 检查目标目录/文件状态；返回结构化报告（只读，不改文件）。 */
export function inspectLinuxReadiness({ dir = defaultDouyinDir(), env = process.env } = {}) {
  const report = {
    platform: process.platform,
    node: process.version,
    dir,
    installed: false,
    version: '',
    osRestricted: false,
    channelPatched: false,
    probePatched: false,
    browserExecutable: '',
    browserCandidates: [],
    issues: [],
    ready: false,
  }
  const manifest = path.join(dir, 'package.json')
  if (fs.existsSync(manifest)) {
    try {
      const pkg = JSON.parse(fs.readFileSync(manifest, 'utf8'))
      report.installed = pkg.name === 'dsh-douyin-browser-local'
      report.version = String(pkg.version || '')
      report.osRestricted = Array.isArray(pkg.os) && pkg.os.length > 0 && !pkg.os.includes('linux')
    } catch {
      report.issues.push('package.json 无法解析')
    }
  } else {
    report.issues.push(`找不到伪人插件目录：${dir}（用 --path 指定解压后的插件目录）`)
  }
  const host = path.join(dir, 'browser-host.mjs')
  if (fs.existsSync(host)) {
    const text = fs.readFileSync(host, 'utf8')
    report.channelPatched = text.includes(PATCH_MARKER)
    report.probePatched = text.includes('findLinuxBrowser')
  } else {
    report.issues.push('找不到 browser-host.mjs')
  }
  const preferred = String(env.DOUYIN_BROWSER_EXECUTABLE || '').trim()
  const candidates = [preferred, ...LINUX_BROWSERS].filter(Boolean)
  for (const candidate of candidates) {
    try {
      report.browserCandidates.push(candidate)
      if (!report.browserExecutable && fs.existsSync(candidate)) report.browserExecutable = candidate
    } catch { /* ignore */ }
  }
  if (!report.browserExecutable) report.issues.push('没有找到 Chromium/Chrome 可执行文件（可设 DOUYIN_BROWSER_EXECUTABLE 指定）')
  report.ready = Boolean(report.installed && report.channelPatched && report.probePatched && !report.osRestricted && report.browserExecutable)
  return report
}

/**
 * 对目标目录打补丁。dir 可以是已安装的 node_modules 副本，也可以是 npm pack 解压后的目录。
 * @returns {{ok: boolean, changed: string[], skipped: string[], backups: string[], error?: string}}
 */
export function applyLinuxPatch({ dir = defaultDouyinDir(), env = process.env, fsImpl = fs } = {}) {
  const result = { ok: false, changed: [], skipped: [], backups: [] }
  try {
    if (!fsImpl.existsSync(dir)) throw new Error(`目录不存在：${dir}`)
    const manifestFile = path.join(dir, 'package.json')
    const hostFile = path.join(dir, 'browser-host.mjs')
    if (!fsImpl.existsSync(manifestFile)) throw new Error('package.json 不存在，确认这是伪人插件目录')

    // 1) package.json：去掉 os 限制（备份后用 JSON 重写，保持其余字段）
    const pkg = JSON.parse(fsImpl.readFileSync(manifestFile, 'utf8'))
    if (Array.isArray(pkg.os) && pkg.os.length) {
      result.backups.push(backupFile(manifestFile))
      delete pkg.os
      fsImpl.writeFileSync(manifestFile, `${JSON.stringify(pkg, null, 2)}\n`, 'utf8')
      result.changed.push('package.json：移除 os 平台限制')
    } else {
      result.skipped.push('package.json：无 os 限制')
    }

    // 2) browser-host.mjs：channel 可配置 + 浏览器探测支持 Linux
    if (!fsImpl.existsSync(hostFile)) throw new Error('browser-host.mjs 不存在，上游版本可能已变，拒绝猜测')
    let host = fsImpl.readFileSync(hostFile, 'utf8')
    if (host.includes(PATCH_MARKER)) {
      result.skipped.push('browser-host.mjs：已打过补丁')
    } else {
      let next = host
      if (!next.includes(CHANNEL_ORIGINAL)) throw new Error('browser-host.mjs 里没找到 channel: msedge，可能上游版本已变，拒绝自动改')
      next = next.replace(CHANNEL_ORIGINAL, CHANNEL_PATCHED)
      if (!next.includes(PROBE_ORIGINAL)) throw new Error('browser-host.mjs 里没找到 probeEdgeInstallation 原文，拒绝自动改')
      next = next.replace(PROBE_ORIGINAL, PROBE_PATCHED)
      result.backups.push(backupFile(hostFile))
      fsImpl.writeFileSync(hostFile, next, 'utf8')
      result.changed.push('browser-host.mjs：浏览器 channel/探测支持 Chromium')
    }

    // 3) 写入一行说明文件，方便回滚/排查
    const note = path.join(dir, 'LINUX-PATCH.txt')
    fsImpl.writeFileSync(note, [
      '本目录已被弧梦大肥鱼通用聊天插件的 Linux 适配器打过补丁（实验性）。',
      `时间：${new Date().toISOString()}`,
      '改动：package.json 去掉 os:win32；browser-host.mjs 的浏览器 channel 改为可配置，探测支持系统 Chromium。',
      '回滚：node scripts/linux-adapter.mjs --revert --path <本目录>',
      '注意：未在真实 Linux 机器上完整验证；出问题先回滚。',
      '',
    ].join('\n'), 'utf8')
    result.ok = true
    return result
  } catch (error) {
    return { ...result, error: String((error && error.message) || error) }
  }
}

/** 回滚补丁：用 .linux-bak 覆盖回去，然后删除备份与说明。 */
export function revertLinuxPatch({ dir = defaultDouyinDir(), fsImpl = fs } = {}) {
  const result = { ok: false, restored: [], missing: [], error: '' }
  try {
    if (!fsImpl.existsSync(dir)) throw new Error(`目录不存在：${dir}`)
    for (const name of ['package.json', 'browser-host.mjs']) {
      const file = path.join(dir, name)
      const backup = `${file}${BACKUP_SUFFIX}`
      if (fsImpl.existsSync(backup)) {
        fsImpl.copyFileSync(backup, file)
        fsImpl.unlinkSync(backup)
        result.restored.push(name)
      } else {
        result.missing.push(name)
      }
    }
    const note = path.join(dir, 'LINUX-PATCH.txt')
    if (fsImpl.existsSync(note)) fsImpl.unlinkSync(note)
    result.ok = true
    return result
  } catch (error) {
    return { ...result, error: String((error && error.message) || error) }
  }
}
