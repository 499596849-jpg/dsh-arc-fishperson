/**
 * 插件配置：包内 config.json 只是默认值模板；用户真实配置存放在
 * %DSH_HOME%/xinhu-persona/settings.json（可用 XINHU_PERSONA_HOME 改目录）。
 *
 * 这样升级插件包不会覆盖用户配置，也不依赖 Cordis Config Schema 的依赖注入。
 */
import path from 'node:path'
import fs from 'node:fs'
import { exists, readJson, readText, writeJsonAtomic, ensureDir, clampInt } from './util.mjs'
import { personaDataDir } from './paths.mjs'

export const SETTINGS_VERSION = 1

export const DEFAULT_CONFIG = Object.freeze({
  version: SETTINGS_VERSION,
  memoryDbPath: '',
  personaCardPath: '',
  douyinRuntimeFile: '',
  hubUrl: 'http://127.0.0.1:4787',
  hubFactsRefresh: true,
  attachPromptContext: false,
  persona: {
    digestMaxChars: 1800,
    chatMaxChars: 2400,
  },
  ops: {
    enabled: true,
    intervalMinutes: 30,
    attachHealthNote: false,
    failureAlertThreshold: 2,
  },
  qqbot: {
    enabled: false,
    autoStart: false,
    appId: '',
    appSecret: '',
    appSecretEnv: 'QQBOT_APP_SECRET',
    sandbox: true,
    /** 空 = 跟随 sandbox 开关选择官方域名；填了则以填的为准（只允许 qq.com 域名）。 */
    apiBase: '',
    allowlist: { users: [], groups: [] },
    pendingLimit: 50,
    quietStart: 23,
    quietEnd: 8,
    dailyReplyBudget: 200,
    minReplyIntervalMs: 2500,
    maxReplyChars: 600,
    maxHistoryPerContact: 30,
    shareToSharedMemory: false,
    model: { provider: '', model: '' },
  },
})

const STRING_MAX = 4000

function deepMerge(base, patch) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return base
  const result = Array.isArray(base) ? [...base] : { ...base }
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue
    // 防原型注入：不接受 __proto__ / constructor / prototype。
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue
    if (value && typeof value === 'object' && !Array.isArray(value) && result[key] && typeof result[key] === 'object' && !Array.isArray(result[key])) {
      result[key] = deepMerge(result[key], value)
    } else {
      result[key] = value
    }
  }
  return result
}

/** QQ 官方接口地址只允许 qq.com 域名；空 = 跟随 sandbox 开关，避免 access_token 被发到任意主机。 */
function normalizeApiBase(value) {
  const text = typeof value === 'string' ? value.trim().replace(/\/+$/, '') : ''
  if (!text) return ''
  try {
    const url = new URL(text)
    if (!['https:', 'http:'].includes(url.protocol)) return ''
    if (url.username || url.password || url.search || url.hash) return ''
    const host = url.hostname.toLowerCase()
    if (host === 'qq.com' || host.endsWith('.qq.com')) return text
    return ''
  } catch {
    return ''
  }
}

function asString(value, fallback, maximum = STRING_MAX) {
  return typeof value === 'string' ? value.slice(0, maximum) : fallback
}

function asBool(value, fallback) {
  return typeof value === 'boolean' ? value : fallback
}

function asStringList(value, maximum = 200) {
  if (!Array.isArray(value)) return []
  const result = []
  for (const item of value) {
    const text = typeof item === 'string' ? item.trim() : ''
    if (text && !result.includes(text)) result.push(text.slice(0, 120))
    if (result.length >= maximum) break
  }
  return result
}

function asHour(value, fallback) {
  return clampInt(value, 0, 23, fallback)
}

/** 把任意输入规整成合法配置；丢弃未知字段，避免配置文件被别的版本污染。 */
export function normalizeConfig(input = {}) {
  const source = input && typeof input === 'object' && !Array.isArray(input) ? input : {}
  const persona = source.persona && typeof source.persona === 'object' ? source.persona : {}
  const ops = source.ops && typeof source.ops === 'object' ? source.ops : {}
  const qq = source.qqbot && typeof source.qqbot === 'object' ? source.qqbot : {}
  const qqAllow = qq.allowlist && typeof qq.allowlist === 'object' ? qq.allowlist : {}
  const model = qq.model && typeof qq.model === 'object' ? qq.model : {}

  return {
    version: SETTINGS_VERSION,
    memoryDbPath: asString(source.memoryDbPath, ''),
    personaCardPath: asString(source.personaCardPath, ''),
    douyinRuntimeFile: asString(source.douyinRuntimeFile, ''),
    hubUrl: asString(source.hubUrl, DEFAULT_CONFIG.hubUrl, 500).replace(/\/+$/, ''),
    hubFactsRefresh: asBool(source.hubFactsRefresh, true),
    attachPromptContext: asBool(source.attachPromptContext, false),
    persona: {
      digestMaxChars: clampInt(persona.digestMaxChars, 400, 8000, 1800),
      chatMaxChars: clampInt(persona.chatMaxChars, 400, 12000, 2400),
    },
    ops: {
      enabled: asBool(ops.enabled, true),
      intervalMinutes: clampInt(ops.intervalMinutes, 5, 1440, 30),
      attachHealthNote: asBool(ops.attachHealthNote, false),
      failureAlertThreshold: clampInt(ops.failureAlertThreshold, 1, 20, 2),
    },
    qqbot: {
      enabled: asBool(qq.enabled, false),
      autoStart: asBool(qq.autoStart, false),
      appId: asString(qq.appId, '', 200),
      appSecret: asString(qq.appSecret, '', 500),
      appSecretEnv: asString(qq.appSecretEnv, 'QQBOT_APP_SECRET', 120) || 'QQBOT_APP_SECRET',
      sandbox: asBool(qq.sandbox, true),
      apiBase: normalizeApiBase(qq.apiBase),
      allowlist: {
        users: asStringList(qqAllow.users),
        groups: asStringList(qqAllow.groups),
      },
      pendingLimit: clampInt(qq.pendingLimit, 1, 500, 50),
      quietStart: asHour(qq.quietStart, 23),
      quietEnd: asHour(qq.quietEnd, 8),
      dailyReplyBudget: clampInt(qq.dailyReplyBudget, 1, 5000, 200),
      minReplyIntervalMs: clampInt(qq.minReplyIntervalMs, 0, 60000, 2500),
      maxReplyChars: clampInt(qq.maxReplyChars, 20, 4000, 600),
      maxHistoryPerContact: clampInt(qq.maxHistoryPerContact, 2, 200, 30),
      shareToSharedMemory: asBool(qq.shareToSharedMemory, false),
      model: {
        provider: asString(model.provider, '', 120),
        model: asString(model.model, '', 200),
      },
    },
  }
}

export function settingsPath({ env = process.env, home } = {}) {
  return path.join(personaDataDir(env, home), 'settings.json')
}

/**
 * 读取用户配置；文件不存在时写入默认配置。
 * @returns {{config: object, path: string, created: boolean, warnings: string[]}}
 */
export function loadConfig({ env = process.env, home, dataDir } = {}) {
  const file = dataDir ? path.join(dataDir, 'settings.json') : settingsPath({ env, home })
  const warnings = []
  let raw = null
  const invalid = Symbol('invalid-settings')
  if (exists(file)) {
    const parsed = readJson(file, invalid)
    if (parsed === invalid) warnings.push('settings.json 无法解析，已按默认配置运行（原文件未覆盖）。')
    else raw = parsed
  }
  const config = normalizeConfig(raw || {})
  let created = false
  if (!exists(file)) {
    try {
      ensureDir(path.dirname(file))
      writeJsonAtomic(file, config)
      created = true
    } catch (error) {
      warnings.push(`默认配置写入失败：${String((error && error.message) || error)}`)
    }
  }
  return { config, path: file, created, warnings }
}

const MUTABLE_TOP = new Set([
  'memoryDbPath', 'personaCardPath', 'douyinRuntimeFile', 'hubUrl', 'hubFactsRefresh',
  'attachPromptContext', 'persona', 'ops', 'qqbot',
])

/** 只允许改白名单字段，写回前统一规整。损坏的旧文件先备份再覆盖，避免静默丢配置。 */
export function saveConfig(patch, { env = process.env, home, dataDir } = {}) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new Error('配置补丁必须是对象。')
  const unknown = Object.keys(patch).filter((key) => !MUTABLE_TOP.has(key))
  if (unknown.length) throw new Error(`不支持修改的配置项：${unknown.join('、')}`)
  const file = dataDir ? path.join(dataDir, 'settings.json') : settingsPath({ env, home })
  let backup = ''
  if (exists(file)) {
    try {
      JSON.parse(readText(file, 1024 * 1024).replace(/^\uFEFF/, ''))
    } catch {
      backup = `${file}.bad-${Date.now()}`
      try { fs.renameSync(file, backup) } catch { backup = '' }
    }
  }
  const current = loadConfig({ env, home, dataDir }).config
  const next = normalizeConfig(deepMerge(current, patch))
  ensureDir(path.dirname(file))
  writeJsonAtomic(file, next)
  return { config: next, path: file, ...(backup ? { backup } : {}) }
}

/** 状态输出里不能出现密钥原文。 */
export function publicConfig(config) {
  const copy = JSON.parse(JSON.stringify(config))
  if (copy.qqbot) {
    copy.qqbot.appSecret = copy.qqbot.appSecret ? '[已配置]' : ''
    copy.qqbot.appSecretConfigured = Boolean(copy.qqbot.appSecret)
  }
  return copy
}

/** 优先环境变量，其次配置文件；返回值只在本进程里用，不落日志。 */
export function resolveAppSecret(config, env = process.env) {
  const envName = config?.qqbot?.appSecretEnv
  const fromEnv = envName ? String(env[envName] || '').trim() : ''
  if (fromEnv) return { value: fromEnv, source: `env:${envName}` }
  const fromConfig = String(config?.qqbot?.appSecret || '').trim()
  if (fromConfig) return { value: fromConfig, source: 'settings' }
  return { value: '', source: '' }
}
