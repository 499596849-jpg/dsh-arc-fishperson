/**
 * QQ 官方机器人通道业务层。
 *
 * 负责：许可名单 / pending、静默时段、每日预算、去重、最小间隔、人格回复、被动回复发送、
 * 本地会话历史与状态落盘（原子写、损坏文件先备份再从空开始）。
 *
 * 不直接依赖 Cordis：回复由外部注入的 `generate({ system, history, text })` 生成；
 * 系统提示由外部注入的 `buildSystemPrompt()` 提供；共享记忆写入由 `onSummarize` 回调决定。
 * 只依赖 Node 内置模块 + 本插件内部模块。
 */
import fs from 'node:fs'
import path from 'node:path'
import { QqBotApi, QqBotGateway, buildIntentMask } from './qqbot-api.mjs'
import {
  writeJsonAtomic,
  readText,
  exists,
  scrubSecrets,
  dateInShanghai,
  hourInShanghai,
} from './util.mjs'

const HISTORY_VERSION = 1
const STATE_VERSION = 1
const DEDUPE_LIMIT = 500
const MAX_CONTACTS = 200
const MAX_HISTORY_TEXT = 1000
const GENERATE_TIMEOUT_MS = 15_000
const GENERATE_HISTORY_MESSAGES = 12
const ERROR_MAX_CHARS = 120
const EVENT_TYPES = new Set(['C2C_MESSAGE_CREATE', 'GROUP_AT_MESSAGE_CREATE'])
/** 接收队列上限：超过就丢弃并计数，避免消息洪峰把内存/磁盘打爆。 */
const MAX_EVENT_QUEUE = 50

function clampShort(value, max = ERROR_MAX_CHARS) {
  const text = String(value == null ? '' : value)
  const limit = Math.max(4, Math.floor(Number(max) || ERROR_MAX_CHARS))
  return text.length > limit ? `${text.slice(0, limit - 1)}…` : text
}

/** 日志/错误里不能出现 token 之类的片段；这里统一抹一遍。 */
function safeText(value, max = ERROR_MAX_CHARS) {
  const cleaned = scrubSecrets(String(value == null ? '' : value))
    .replace(/QQBot\s+[A-Za-z0-9._~+/=-]+/g, 'QQBot [凭据已隐去]')
  return clampShort(cleaned.replace(/\s+/g, ' ').trim(), max)
}

function asId(value) {
  if (typeof value === 'string') return value.trim()
  if (typeof value === 'number' && Number.isSafeInteger(value)) return String(value)
  return ''
}

function asString(value) {
  return typeof value === 'string' ? value : ''
}

/**
 * 判断某个小时是否落在静默时段内；支持跨午夜（如 23 -> 8），start===end 视为不静默。
 */
export function isQuietHour(hour, start, end) {
  const value = Number(hour)
  const from = Math.trunc(Number(start))
  const to = Math.trunc(Number(end))
  if (!Number.isFinite(value) || !Number.isFinite(from) || !Number.isFinite(to)) return false
  if (from < 0 || from > 23 || to < 0 || to > 23) return false
  if (from === to) return false
  const current = ((value % 24) + 24) % 24
  if (from < to) return current >= from && current < to
  return current >= from || current < to
}

/** QQ 通道：许可名单 + 静默时段 + 预算 + 去重 + 人格回复 + 本地记录。 */
export class QqBotChannel {
  constructor({
    config,
    dataDir,
    api,
    gateway,
    generate,
    buildSystemPrompt,
    logger = () => {},
    now = Date.now,
    onSummarize = null,
    generateTimeoutMs = GENERATE_TIMEOUT_MS,
  } = {}) {
    this.config = config && typeof config === 'object' ? config : {}
    this.dataDir = typeof dataDir === 'string' ? dataDir : ''
    this.api = api || null
    this.gateway = gateway || null
    this.generate = typeof generate === 'function' ? generate : null
    this.buildSystemPrompt = typeof buildSystemPrompt === 'function' ? buildSystemPrompt : null
    this.onSummarize = typeof onSummarize === 'function' ? onSummarize : null
    this.logger = typeof logger === 'function' ? logger : () => {}
    this.now = typeof now === 'function' ? now : Date.now
    const timeout = Number(generateTimeoutMs)
    this.generateTimeoutMs = Number.isFinite(timeout) && timeout > 0 ? Math.floor(timeout) : GENERATE_TIMEOUT_MS

    const dir = this.dataDir ? path.join(this.dataDir, 'qqbot') : ''
    this.historyPath = dir ? path.join(dir, 'history.json') : ''
    this.statePath = dir ? path.join(dir, 'state.json') : ''

    this.running = false
    this.lastError = ''
    this._gatewayStarted = false
    this._queue = Promise.resolve()
    this._queued = 0
    this._dropped = 0
    this._seen = new Map()
    this.history = this._loadHistory()
    this.state = this._loadState()
    for (const key of Array.isArray(this.state.seen) ? this.state.seen : []) {
      if (typeof key === 'string' && key) this._seen.set(key, true)
    }
    while (this._seen.size > DEDUPE_LIMIT) {
      const oldest = this._seen.keys().next().value
      this._seen.delete(oldest)
    }
    this.state.seen = [...this._seen.keys()]

    // 没有外部注入 api 时，允许直接用 config 里的凭据自建（环境变量解析由调用方负责）。
    if (!this.api && this.config.appId && this.config.appSecret) {
      this.api = new QqBotApi({
        appId: this.config.appId,
        appSecret: this.config.appSecret,
        now: () => this._clock(),
      })
    }
  }

  _clock() {
    const value = Number(this.now())
    return Number.isFinite(value) ? value : Date.now()
  }

  /** 启动通道：已有 gateway 时只调它的 start()（事件订阅由调用方接好）；否则用 api 自建。 */
  start() {
    if (this.running) return this.status()
    if (this.config.enabled === false) {
      this.lastError = 'QQ 通道未启用。'
      return this.status()
    }
    if (!this.gateway) {
      if (!this.api) {
        this.lastError = 'QQ 机器人未配置 appId/appSecret，无法启动。'
        return this.status()
      }
      try {
        this.gateway = new QqBotGateway({
          api: this.api,
          intents: buildIntentMask(),
          onEvent: (event) => this.handleEvent(event),
          logger: (line) => this.logger(line),
        })
      } catch {
        this.lastError = '创建 QQ 网关失败。'
        return this.status()
      }
    }
    this.running = true
    this.lastError = ''
    this._gatewayStarted = true
    try {
      const started = this.gateway.start()
      if (started && typeof started.catch === 'function') {
        started.catch(() => {
          this.running = false
          this.lastError = 'QQ 网关启动失败，稍后重试。'
        })
      }
    } catch {
      this.running = false
      this._gatewayStarted = false
      this.lastError = 'QQ 网关启动失败，稍后重试。'
    }
    return this.status()
  }

  /** 幂等停止：gateway 无论自建还是外部传入都会停掉，定时器由 gateway 负责清理。 */
  stop() {
    const shouldStop = this.running || this._gatewayStarted
    this.running = false
    if (shouldStop && this.gateway && typeof this.gateway.stop === 'function') {
      try {
        this.gateway.stop()
      } catch {
        this.lastError = '停止 QQ 网关失败。'
      }
    }
    this._gatewayStarted = false
    return this.status()
  }

  status() {
    const now = this._clock()
    const today = dateInShanghai(now)
    const replies = this.state.day && this.state.day.date === today
      ? Math.max(0, Number(this.state.day.replies) || 0)
      : 0
    const gateway = this.gateway && typeof this.gateway.status === 'function'
      ? this.gateway.status()
      : { state: 'stopped', lastEventAt: null, seq: null, reconnects: 0, lastError: '' }
    return {
      enabled: Boolean(this.config.enabled),
      running: Boolean(this.running),
      sandbox: Boolean(this.config.sandbox),
      gateway,
      allowlist: this._allowlistCopy(),
      pendingCount: this._pendingCount(),
      lastMessageAt: this._lastMessageAt(),
      queued: this._queued,
      dropped: this._dropped,
      today: { date: today, replies, budget: this._budget() },
      quiet: isQuietHour(hourInShanghai(now), this.config.quietStart, this.config.quietEnd),
      lastError: this.lastError ? safeText(this.lastError, ERROR_MAX_CHARS) : '',
    }
  }

  /** 待放行名单（最多 pendingLimit 条），只回短文本。 */
  pending() {
    const limit = this._pendingLimit()
    const read = (map) => Object.values(map && typeof map === 'object' ? map : {})
      .filter((item) => item && typeof item === 'object')
      .map((item) => ({
        id: asId(item.id),
        name: clampShort(asString(item.name), 120),
        firstSeenAt: Number(item.firstSeenAt) || 0,
        lastMessageAt: Number(item.lastMessageAt) || 0,
      }))
      .filter((item) => item.id)
      .sort((left, right) => left.firstSeenAt - right.firstSeenAt)
    const users = read(this.state.pending && this.state.pending.users).slice(0, limit)
    const groups = read(this.state.pending && this.state.pending.groups)
      .slice(0, Math.max(0, limit - users.length))
    return { users, groups }
  }

  /**
   * 放行 / 拒绝 / 移除联系人：只改内存里的 config.allowlist（持久化由调用方做）并清理 pending。
   */
  allow({ kind, id, action } = {}) {
    const bucket = kind === 'user' ? 'users' : kind === 'group' ? 'groups' : ''
    if (!bucket) return { ok: false, error: 'kind 只能是 user 或 group。', allowlist: this._allowlistCopy() }
    const value = typeof id === 'string' ? id.trim() : ''
    if (!value) return { ok: false, error: '联系人/群 id 不能为空。', allowlist: this._allowlistCopy() }
    if (action !== 'allow' && action !== 'deny' && action !== 'remove') {
      return { ok: false, error: 'action 只能是 allow / deny / remove。', allowlist: this._allowlistCopy() }
    }
    if (!this.config.allowlist || typeof this.config.allowlist !== 'object') {
      this.config.allowlist = { users: [], groups: [] }
    }
    if (!Array.isArray(this.config.allowlist[bucket])) this.config.allowlist[bucket] = []
    const list = this.config.allowlist[bucket]
    const index = list.indexOf(value)
    if (action === 'allow') {
      if (index < 0) list.push(value)
    } else if (index >= 0) {
      list.splice(index, 1)
    }
    let changedState = false
    const pendingBucket = this.state.pending && this.state.pending[bucket]
    if (pendingBucket && Object.hasOwn(pendingBucket, value)) {
      delete pendingBucket[value]
      changedState = true
    }
    if (changedState) this._saveState()
    return { ok: true, allowlist: this._allowlistCopy() }
  }

  /** 某个联系人的最近会话（只读副本，最多 maxHistoryPerContact 条）。 */
  historyOf(id) {
    const key = typeof id === 'string' ? id.trim() : ''
    const contact = key && this.history.contacts ? this.history.contacts[key] : null
    if (!contact || !Array.isArray(contact.messages)) return []
    return contact.messages.slice(-this._maxHistory()).map((message) => ({
      role: message.role === 'assistant' ? 'assistant' : 'user',
      text: typeof message.text === 'string' ? message.text : '',
      at: Number(message.at) || 0,
    }))
  }

  /**
   * 网关心跳进来的事件：串行处理，避免 history/state 并发写。
   * @returns {Promise<{handled: boolean, replied?: boolean, reason?: string}>}
   */
  handleEvent(event) {
    // 接收侧自我限流：消息洪峰不无限堆内存，超出直接丢弃并计数。
    if (this._queued >= MAX_EVENT_QUEUE) {
      this._dropped = (this._dropped || 0) + 1
      return Promise.resolve({ handled: false, reason: 'busy' })
    }
    this._queued += 1
    const run = this._queue
      .then(() => this._handleOne(event))
      .catch(() => {
        this.lastError = '处理 QQ 消息出错，已跳过。'
        return { handled: false, reason: 'error' }
      })
      .finally(() => { this._queued = Math.max(0, this._queued - 1) })
    this._queue = run.then(() => undefined, () => undefined)
    return run
  }

  // ---- 单个事件的处理 -------------------------------------------------------

  async _handleOne(event) {
    const type = event && typeof event.type === 'string' ? event.type : ''
    if (!EVENT_TYPES.has(type)) return { handled: false, reason: 'ignored' }
    const message = this._extract(event)
    if (!message || !message.id) return { handled: false, reason: 'invalid' }

    const now = this._clock()
    const today = dateInShanghai(now)
    this._rollDay(today)

    // 同一条消息（msgId / gateway event id）只处理一次。
    const keys = []
    if (message.msgId) keys.push(`msg:${message.msgId}`)
    if (message.eventId) keys.push(`event:${message.eventId}`)
    for (const key of keys) if (this._seen.has(key)) return { handled: false, reason: 'duplicate' }
    for (const key of keys) this._rememberSeen(key)

    // 名单外：只记 pending，不回复；只有新增 pending 才落盘（防止消息洪峰反复写盘）。
    if (!this._isAllowed(message)) {
      const changed = this._addPending(message, now)
      if (changed) this._saveState()
      return { handled: true, replied: false, reason: 'pending', kind: message.kind, id: message.id }
    }

    const recentHistory = this.historyOf(message.id)
      .slice(-GENERATE_HISTORY_MESSAGES)
      .map((item) => ({ role: item.role, text: item.text }))
    const contact = this._ensureContact(message, now)
    if (message.content) {
      this._appendMessage(contact, {
        role: 'user',
        text: clampShort(message.content, MAX_HISTORY_TEXT),
        at: now,
      })
    }
    this._saveHistory()

    if (isQuietHour(hourInShanghai(now), this.config.quietStart, this.config.quietEnd)) {
      this._saveState()
      return { handled: true, replied: false, reason: 'quiet' }
    }
    if (!message.content.trim()) {
      this._saveState()
      return { handled: true, replied: false, reason: 'empty' }
    }
    if (contact.paused === true) {
      this._saveState()
      return { handled: true, replied: false, reason: 'paused' }
    }
    if (this.state.day.replies >= this._budget()) {
      this._saveState()
      return { handled: true, replied: false, reason: 'budget' }
    }
    const minInterval = Math.max(0, Number(this.config.minReplyIntervalMs) || 0)
    const lastReplyAt = Number(this.state.lastReplyAt[message.id] || 0)
    if (minInterval > 0 && lastReplyAt > 0 && now - lastReplyAt < minInterval) {
      this._saveState()
      return { handled: true, replied: false, reason: 'interval' }
    }
    if (!message.msgId) {
      this._saveState()
      return { handled: true, replied: false, reason: 'no-msg-id' }
    }
    if (!this.api || typeof this.api.sendC2C !== 'function' || typeof this.api.sendGroup !== 'function') {
      this.lastError = 'QQ 机器人 API 未就绪，无法发送。'
      this._saveState()
      return { handled: true, replied: false, reason: 'no-api' }
    }

    let rawReply = ''
    try {
      const system = await this._systemPrompt()
      rawReply = await this._generate({ system, history: recentHistory, text: message.content })
    } catch (error) {
      this.lastError = error && error.qqbotTimeout
        ? '生成 QQ 回复超时，已跳过。'
        : '生成 QQ 回复失败，已跳过。'
      this._saveState()
      return { handled: true, replied: false, reason: 'generate-failed' }
    }
    const content = this._cleanReply(rawReply)
    if (!content) {
      this.lastError = '模型返回空回复，已跳过。'
      this._saveState()
      return { handled: true, replied: false, reason: 'empty-reply' }
    }

    this.state.msgSeq = (Number(this.state.msgSeq) || 0) + 1
    const msgSeq = this.state.msgSeq
    try {
      if (message.kind === 'user') {
        await this.api.sendC2C({ openid: message.id, content, msgId: message.msgId, msgSeq })
      } else {
        await this.api.sendGroup({ groupOpenid: message.id, content, msgId: message.msgId, msgSeq })
      }
    } catch {
      this.lastError = '发送 QQ 回复失败，已跳过。'
      this._saveState()
      this._saveHistory()
      return { handled: true, replied: false, reason: 'send-failed' }
    }

    this._rollDay(today)
    this.state.day.replies += 1
    this.state.lastReplyAt[message.id] = now
    this._appendMessage(contact, { role: 'assistant', text: content, at: now })
    this._saveState()
    this._saveHistory()
    this._summarize(message, content)
    return { handled: true, replied: true, kind: message.kind, id: message.id, msgId: message.msgId, msgSeq }
  }

  _extract(event) {
    const type = event && typeof event.type === 'string' ? event.type : ''
    const data = event && event.data && typeof event.data === 'object' ? event.data : {}
    const author = data.author && typeof data.author === 'object' ? data.author : {}
    if (type === 'C2C_MESSAGE_CREATE') {
      return {
        kind: 'user',
        id: asId(author.user_openid ?? author.id ?? data.openid),
        name: clampShort(asString(author.username ?? author.nick ?? data.author_name), 120),
        content: asString(data.content),
        msgId: asId(data.id),
        eventId: asId(event.id),
      }
    }
    if (type === 'GROUP_AT_MESSAGE_CREATE') {
      return {
        kind: 'group',
        id: asId(data.group_openid ?? data.group_id),
        name: '',
        memberId: asId(author.member_openid ?? author.id),
        memberName: clampShort(asString(author.member_name ?? author.username), 120),
        content: asString(data.content),
        msgId: asId(data.id),
        eventId: asId(event.id),
      }
    }
    return null
  }

  _isAllowed(message) {
    const allowlist = this.config.allowlist && typeof this.config.allowlist === 'object' ? this.config.allowlist : {}
    const list = message.kind === 'group' ? allowlist.groups : allowlist.users
    return Array.isArray(list) && list.map((item) => asId(item)).includes(message.id)
  }

  _addPending(message, now) {
    if (!this.state.pending || typeof this.state.pending !== 'object') {
      this.state.pending = { users: {}, groups: {} }
    }
    const bucket = message.kind === 'group' ? 'groups' : 'users'
    if (!this.state.pending[bucket] || typeof this.state.pending[bucket] !== 'object') {
      this.state.pending[bucket] = {}
    }
    const map = this.state.pending[bucket]
    const existing = map[message.id]
    if (existing) {
      existing.lastMessageAt = now
      if (message.name) existing.name = clampShort(message.name, 120)
      return false
    }
    if (this._pendingCount() >= this._pendingLimit()) return false
    map[message.id] = {
      id: message.id,
      name: clampShort(message.name || message.memberName || '', 120),
      firstSeenAt: now,
      lastMessageAt: now,
    }
    return true
  }

  _ensureContact(message, now) {
    const contacts = this.history.contacts
    let contact = contacts[message.id]
    if (!contact || typeof contact !== 'object') {
      contact = { kind: message.kind, name: '', messages: [], lastAt: 0 }
      contacts[message.id] = contact
      this._pruneContacts()
    }
    contact.kind = message.kind
    if (message.name) contact.name = clampShort(message.name, 120)
    if (!Array.isArray(contact.messages)) contact.messages = []
    contact.lastAt = now
    return contact
  }

  _appendMessage(contact, record) {
    contact.messages.push(record)
    const max = this._maxHistory()
    if (contact.messages.length > max) contact.messages = contact.messages.slice(-max)
    contact.lastAt = record.at
  }

  _pruneContacts() {
    const contacts = this.history.contacts
    const ids = Object.keys(contacts)
    if (ids.length <= MAX_CONTACTS) return
    ids.sort((left, right) => (Number(contacts[left]?.lastAt) || 0) - (Number(contacts[right]?.lastAt) || 0))
    for (const id of ids.slice(0, ids.length - MAX_CONTACTS)) delete contacts[id]
  }

  _rememberSeen(key) {
    if (!key) return
    this._seen.delete(key)
    this._seen.set(key, true)
    while (this._seen.size > DEDUPE_LIMIT) {
      const oldest = this._seen.keys().next().value
      this._seen.delete(oldest)
    }
    this.state.seen = [...this._seen.keys()]
  }

  _rollDay(today) {
    if (!this.state.day || typeof this.state.day !== 'object') {
      this.state.day = { date: today, replies: 0 }
      return
    }
    if (this.state.day.date !== today) {
      this.state.day.date = today
      this.state.day.replies = 0
    }
    const replies = Number(this.state.day.replies)
    this.state.day.replies = Number.isSafeInteger(replies) && replies >= 0 ? replies : 0
  }

  async _systemPrompt() {
    if (typeof this.buildSystemPrompt !== 'function') return ''
    try {
      const text = await this.buildSystemPrompt()
      return typeof text === 'string' ? text : ''
    } catch {
      return ''
    }
  }

  async _generate({ system, history, text }) {
    if (typeof this.generate !== 'function') throw new Error('未注入回复生成函数。')
    const timeoutError = new Error('生成 QQ 回复超时。')
    timeoutError.qqbotTimeout = true
    let timer = null
    const timeout = new Promise((resolve, reject) => {
      timer = setTimeout(() => reject(timeoutError), this.generateTimeoutMs)
      if (timer && typeof timer.unref === 'function') timer.unref()
    })
    try {
      return await Promise.race([
        Promise.resolve().then(() => this.generate({ system, history, text })),
        timeout,
      ])
    } finally {
      if (timer) clearTimeout(timer)
    }
  }

  _cleanReply(value) {
    if (typeof value !== 'string') return ''
    const max = Math.max(20, Math.floor(Number(this.config.maxReplyChars) || 600))
    const text = scrubSecrets(value).replace(/\u0000/g, '').trim()
    if (!text) return ''
    return text.length > max ? `${text.slice(0, Math.max(1, max - 1))}…` : text
  }

  _summarize(message, reply) {
    if (this.config.shareToSharedMemory !== true || typeof this.onSummarize !== 'function') return
    const summary = clampShort(`${message.content}\n${reply}`, 240)
    try {
      // summary 是契约字段；userText / reply 是给 index.js 组装摘要用的原始两段。
      const result = this.onSummarize({ kind: message.kind, id: message.id, summary, userText: message.content, reply })
      if (result && typeof result.catch === 'function') result.catch(() => {})
    } catch {
      // 共享记忆写入失败不能影响通道本身。
    }
  }

  _budget() {
    const value = Number(this.config.dailyReplyBudget)
    return Number.isSafeInteger(value) && value >= 1 ? value : 200
  }

  _maxHistory() {
    const value = Number(this.config.maxHistoryPerContact)
    return Number.isSafeInteger(value) && value >= 2 ? value : 30
  }

  _pendingLimit() {
    const value = Number(this.config.pendingLimit)
    return Number.isSafeInteger(value) && value >= 1 ? value : 50
  }

  _pendingCount() {
    const pending = this.state.pending && typeof this.state.pending === 'object' ? this.state.pending : {}
    return Object.keys(pending.users || {}).length + Object.keys(pending.groups || {}).length
  }

  _allowlistCopy() {
    const allowlist = this.config.allowlist && typeof this.config.allowlist === 'object' ? this.config.allowlist : {}
    return {
      users: Array.isArray(allowlist.users) ? [...allowlist.users] : [],
      groups: Array.isArray(allowlist.groups) ? [...allowlist.groups] : [],
    }
  }

  _lastMessageAt() {
    let latest = null
    const bump = (value) => {
      const at = Number(value) || 0
      if (at > 0 && (latest === null || at > latest)) latest = at
    }
    for (const contact of Object.values(this.history.contacts || {})) {
      if (contact && typeof contact === 'object') bump(contact.lastAt)
    }
    const pending = this.state.pending || {}
    for (const bucket of ['users', 'groups']) {
      for (const item of Object.values(pending[bucket] || {})) {
        if (item && typeof item === 'object') bump(item.lastMessageAt)
      }
    }
    return latest
  }

  // ---- 本地读取 / 原子落盘 ------------------------------------------------

  _loadJson(file, label) {
    if (!file) return null
    let text = ''
    try {
      if (!exists(file)) return null
      text = readText(file, 8 * 1024 * 1024)
    } catch {
      this.logger(`${label}读取失败，按空数据处理。`)
      return null
    }
    try {
      const parsed = JSON.parse(text)
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('bad shape')
      return parsed
    } catch {
      this._backupCorrupt(file, label)
      return null
    }
  }

  /** 损坏文件先改名备份再重来，不直接覆盖原文件。 */
  _backupCorrupt(file, label) {
    const backup = `${file}.bad-${Date.now()}-${process.pid}`
    try {
      fs.renameSync(file, backup)
      this.logger(`${label}文件损坏，已备份为 ${path.basename(backup)}。`)
    } catch {
      try {
        fs.unlinkSync(file)
      } catch {
        // 删不掉也不影响从空数据启动。
      }
      this.logger(`${label}文件损坏且无法备份，已忽略。`)
    }
  }

  _loadHistory() {
    const empty = { version: HISTORY_VERSION, contacts: {} }
    const parsed = this._loadJson(this.historyPath, 'QQ 会话历史')
    if (!parsed) return empty
    const contacts = {}
    const max = this._maxHistory()
    const source = parsed.contacts && typeof parsed.contacts === 'object' && !Array.isArray(parsed.contacts)
      ? parsed.contacts
      : {}
    for (const [id, value] of Object.entries(source)) {
      if (!id || !value || typeof value !== 'object' || Array.isArray(value)) continue
      const messages = Array.isArray(value.messages)
        ? value.messages
          .filter((item) => item && typeof item === 'object' && !Array.isArray(item))
          .slice(-max)
          .map((item) => ({
            role: item.role === 'assistant' ? 'assistant' : 'user',
            text: clampShort(asString(item.text), MAX_HISTORY_TEXT),
            at: Number(item.at) || 0,
          }))
        : []
      contacts[id] = {
        kind: value.kind === 'group' ? 'group' : 'user',
        name: clampShort(asString(value.name), 120),
        messages,
        lastAt: Number(value.lastAt) || 0,
        ...(value.paused === true ? { paused: true } : {}),
      }
    }
    this.history = { version: HISTORY_VERSION, contacts }
    this._pruneContacts()
    return { version: HISTORY_VERSION, contacts }
  }

  _loadState() {
    const today = dateInShanghai(this._clock())
    const state = {
      version: STATE_VERSION,
      day: { date: today, replies: 0 },
      lastReplyAt: {},
      pending: { users: {}, groups: {} },
      seen: [],
      msgSeq: 0,
    }
    const parsed = this._loadJson(this.statePath, 'QQ 通道状态')
    if (!parsed) return state
    if (parsed.day && typeof parsed.day === 'object') {
      if (typeof parsed.day.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(parsed.day.date)) {
        state.day.date = parsed.day.date
      }
      const replies = Number(parsed.day.replies)
      state.day.replies = Number.isSafeInteger(replies) && replies >= 0 ? replies : 0
    }
    if (parsed.lastReplyAt && typeof parsed.lastReplyAt === 'object' && !Array.isArray(parsed.lastReplyAt)) {
      for (const [id, at] of Object.entries(parsed.lastReplyAt).slice(-MAX_CONTACTS)) {
        const value = Number(at)
        if (id && Number.isFinite(value) && value > 0) state.lastReplyAt[id] = value
      }
    }
    const limit = this._pendingLimit()
    let total = 0
    for (const bucket of ['users', 'groups']) {
      const source = parsed.pending && typeof parsed.pending === 'object' && parsed.pending[bucket]
      if (!source || typeof source !== 'object' || Array.isArray(source)) continue
      for (const item of Object.values(source)) {
        if (total >= limit) break
        if (!item || typeof item !== 'object') continue
        const id = asId(item.id)
        if (!id) continue
        const firstSeenAt = Number(item.firstSeenAt) || 0
        const lastMessageAt = Number(item.lastMessageAt) || firstSeenAt
        state.pending[bucket][id] = {
          id,
          name: clampShort(asString(item.name), 120),
          firstSeenAt,
          lastMessageAt,
        }
        total += 1
      }
    }
    if (Array.isArray(parsed.seen)) {
      state.seen = parsed.seen.filter((key) => typeof key === 'string' && key).slice(-DEDUPE_LIMIT)
    }
    const msgSeq = Number(parsed.msgSeq)
    state.msgSeq = Number.isSafeInteger(msgSeq) && msgSeq >= 0 ? msgSeq : 0
    return state
  }

  _saveState() {
    if (!this.statePath) return
    try {
      writeJsonAtomic(this.statePath, this.state)
    } catch {
      this.logger('QQ 通道状态写入失败。')
    }
  }

  _saveHistory() {
    if (!this.historyPath) return
    try {
      writeJsonAtomic(this.historyPath, this.history)
    } catch {
      this.logger('QQ 会话历史写入失败。')
    }
  }
}
