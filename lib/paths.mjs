/**
 * 运行位置探测：找到伪人插件（dsh-douyin-browser-local）的真实 state / memory 目录。
 *
 * 伪人插件把位置写在 %DSH_HOME%/douyin-browser/runtime-location.json（环境变量
 * DOUYIN_RUNTIME_LOCATION_FILE 可覆盖）。本模块只读这个记录，不创建目录、不迁移数据，
 * 也不假定数据一定在默认位置——换机、换盘以后仍然能用。
 */
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'

export const DEFAULT_DOUYIN_ROOT = '.dsh/douyin-browser'

/**
 * 校验一个路径是否在允许目录内（resolve + realpath 前缀检查），
 * 防止配置/工具把文件读写引到任意位置。只读，不创建任何东西。
 * @returns {{ok: true, path: string} | {ok: false, error: string}}
 */
export function resolveWithinRoot(file, allowedRoots = []) {
  const text = typeof file === 'string' ? file.trim() : ''
  if (!text) return { ok: false, error: '路径为空' }
  if (!path.isAbsolute(text)) return { ok: false, error: '必须是绝对路径' }
  const target = path.resolve(text)
  const roots = (Array.isArray(allowedRoots) ? allowedRoots : [])
    .filter((item) => typeof item === 'string' && item.trim())
    .map((item) => path.resolve(item))
  if (!roots.length) return { ok: false, error: '没有允许目录' }
  let resolved = target
  try {
    resolved = fs.realpathSync(target)
  } catch {
    try { resolved = path.join(fs.realpathSync(path.dirname(target)), path.basename(target)) } catch { /* 目标还不存在时用 resolve 结果 */ }
  }
  const within = roots.some((root) => {
    let realRoot = root
    try { realRoot = fs.realpathSync(root) } catch { /* 根目录还不存在时用 resolve 结果 */ }
    return resolved === realRoot || resolved.startsWith(realRoot + path.sep)
  })
  return within ? { ok: true, path: resolved } : { ok: false, error: '不在允许目录内' }
}

function str(value) {
  return typeof value === 'string' ? value.trim() : ''
}

export function dshHome(env = process.env, home = os.homedir()) {
  const explicit = str(env.DSH_HOME)
  return explicit ? path.normalize(explicit) : path.join(home, '.dsh')
}

export function personaDataDir(env = process.env, home = os.homedir()) {
  const explicit = str(env.XINHU_PERSONA_HOME)
  return explicit ? path.normalize(explicit) : path.join(dshHome(env, home), 'xinhu-persona')
}

export function douyinRuntimeLocationFile(env = process.env, home = os.homedir()) {
  const explicit = str(env.DOUYIN_RUNTIME_LOCATION_FILE)
  return explicit ? path.normalize(explicit) : path.join(dshHome(env, home), 'douyin-browser', 'runtime-location.json')
}

function absoluteOr(value, fallback) {
  const text = str(value)
  if (!text) return fallback
  return path.isAbsolute(text) ? path.normalize(text) : fallback
}

/**
 * 读取伪人插件的运行位置记录。
 * @returns {{
 *  available: boolean, locationFile: string, locationError: string,
 *  stateDir: string, memoryDir: string, memoryDbPath: string,
 *  personaCardPath: string, personaStatePath: string, reportsDir: string,
 *  videoPolicyPath: string, watchStatePath: string, scheduleRunsPath: string,
 *  usageDir: string, watchLoopLockPath: string,
 * }}
 */
export function detectDouyin(env = process.env, home = os.homedir()) {
  const locationFile = douyinRuntimeLocationFile(env, home)
  const fallbackRoot = path.join(dshHome(env, home), 'douyin-browser')
  const fallbackMemoryDir = path.join(fallbackRoot, 'memory')
  let stored = {}
  let locationError = ''
  let available = false
  try {
    const raw = fs.readFileSync(locationFile, 'utf8').replace(/^\uFEFF/, '')
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || parsed.version !== 1) {
      locationError = '运行位置记录版本不是 1，已回退到默认目录。'
    } else {
      stored = parsed
      available = true
    }
  } catch (error) {
    locationError = error && error.code === 'ENOENT' ? '还没有安装/启动过伪人插件。' : `运行位置记录无法读取：${String((error && error.message) || error)}`
  }

  const stateDir = absoluteOr(stored.stateDir, path.join(fallbackRoot, 'state'))
  const envMemory = str(env.DEEPSEEK_SHARED_MEMORY_DB)
  const memoryDbPath = envMemory
    ? path.normalize(envMemory)
    : absoluteOr(stored.memoryDbPath, stored.memoryDir ? path.join(path.normalize(stored.memoryDir), 'shared.sqlite') : path.join(fallbackMemoryDir, 'shared.sqlite'))
  const memoryDir = absoluteOr(stored.memoryDir, path.dirname(memoryDbPath))
  const personaCardPath = path.join(memoryDir, 'persona', 'role-card.md')
  const personaStatePath = path.join(memoryDir, 'persona', 'state.json')
  const reportsDir = path.join(memoryDir, 'reports', 'videos')

  return {
    available,
    locationFile,
    locationError,
    stateDir,
    memoryDir,
    memoryDbPath,
    personaCardPath,
    personaStatePath,
    reportsDir,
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
  }
}
