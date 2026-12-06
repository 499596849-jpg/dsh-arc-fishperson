/**
 * QQ 官方机器人（QQ 开放平台）HTTP + WebSocket 客户端。
 *
 * 只依赖 Node 内置能力：HTTP 用注入的 fetch（默认 globalThis.fetch），
 * 网关用注入的 WebSocket（默认 globalThis.WebSocket）。测试注入假实现即可离线验证，
 * 不需要任何真实 AppID / Secret。
 *
 * 约定：错误消息、日志、status() 里都不出现 appSecret 与 access_token。
 */
import { scrubSecrets } from './util.mjs'

export const QQ_API_BASE = 'https://api.sgroup.qq.com'
export const QQ_TOKEN_URL = 'https://bots.qq.com/app/getAppAccessToken'
export const INTENT = {
  GUILDS: 1 << 0,
  C2C_MESSAGE_CREATE: 1 << 25,
  GROUP_AT_MESSAGE_CREATE: 1 << 30,
}

const DEFAULT_INTENT_NAMES = ['C2C_MESSAGE_CREATE', 'GROUP_AT_MESSAGE_CREATE']
/** QQ 沙箱环境域名（与 botpy 保持一致）；不进 status，也不包含任何密钥。 */
const SANDBOX_API_BASE = 'https://sandbox.api.sgroup.qq.com'
const HEARTBEAT_DEFAULT_MS = 41_250
const HEARTBEAT_MAX_MS = 600_000
const RECONNECT_BASE_MS = 1_000
const RECONNECT_MAX_DELAY_MS = 30_000
const TOKEN_REFRESH_MARGIN_MS = 60_000

function clampText(value, max = 200) {
  const text = String(value == null ? '' : value)
  const limit = Math.max(2, Math.floor(Number(max) || 200))
  return text.length > limit ? `${text.slice(0, limit - 1)}…` : text
}

/** 错误消息只保留一句中文说明，并抹掉可能带上的 token 片段。 */
function safeErrorText(value, max = 200) {
  const text = String((value && value.message) || value || '未知错误')
  const cleaned = scrubSecrets(text).replace(/QQBot\s+[A-Za-z0-9._~+/=-]+/g, 'QQBot [凭据已隐去]')
  return clampText(cleaned, max)
}

/** 把事件名列表转成 intents 位掩码；空数组/缺省用默认的两条消息事件。 */
export function buildIntentMask(names = ['C2C_MESSAGE_CREATE', 'GROUP_AT_MESSAGE_CREATE']) {
  const list = Array.isArray(names) && names.length ? names : DEFAULT_INTENT_NAMES
  let mask = 0
  for (const name of list) {
    if (!Object.hasOwn(INTENT, String(name))) continue
    const bit = INTENT[String(name)]
    if (Number.isSafeInteger(bit) && bit > 0) mask |= bit
  }
  return mask
}

function isOkStatus(response) {
  if (!response || typeof response !== 'object') return false
  if (response.ok === true) return true
  const status = Number(response.status)
  return Number.isFinite(status) && status >= 200 && status < 300
}

function statusCode(response) {
  const status = Number(response && response.status)
  return Number.isFinite(status) ? status : 0
}

function httpError(label, response, data) {
  const code = data && typeof data === 'object' ? (data.code ?? data.err_code) : undefined
  const codeNumber = Number(code)
  const suffix = code !== undefined && code !== null && Number.isFinite(codeNumber) ? `，错误码 ${codeNumber}` : ''
  return new Error(`${label}失败（HTTP ${statusCode(response)}${suffix}）。`)
}

/** QQ 开放平台 HTTP 客户端：token 缓存 + 401 自动刷新一次。 */
export class QqBotApi {
  constructor({
    appId,
    appSecret,
    apiBase,
    tokenUrl = QQ_TOKEN_URL,
    fetchImpl = globalThis.fetch,
    now = Date.now,
    sandbox = false,
  } = {}) {
    this.appId = String(appId == null ? '' : appId).trim()
    this.appSecret = String(appSecret == null ? '' : appSecret).trim()
    // 显式传了 apiBase 就以它为准；否则 sandbox=true 走 QQ 沙箱域名（与 botpy 行为一致）。
    const explicitBase = typeof apiBase === 'string' ? apiBase.trim() : ''
    const base = explicitBase || (sandbox === true ? SANDBOX_API_BASE : QQ_API_BASE)
    this.apiBase = String(base).replace(/\/+$/, '')
    this.sandbox = sandbox === true
    this.tokenUrl = String(tokenUrl || QQ_TOKEN_URL)
    this.fetchImpl = fetchImpl
    this.now = typeof now === 'function' ? now : Date.now
    /** @type {{value: string, expiresAt: number, refreshAt: number}|null} */
    this.token = null
    this.tokenPromise = null
    this.tokenGeneration = 0
  }

  _clock() {
    const value = Number(this.now())
    return Number.isFinite(value) ? value : Date.now()
  }

  /** 取 access_token：缓存到过期前 60 秒；并发调用只请求一次。 */
  async accessToken() {
    const now = this._clock()
    if (this.token && now < this.token.refreshAt) return this.token.value
    if (this.tokenPromise) return this.tokenPromise
    const generation = this.tokenGeneration
    const pending = this._requestToken(now, generation).finally(() => {
      if (this.tokenPromise === pending) this.tokenPromise = null
    })
    this.tokenPromise = pending
    return pending
  }

  async _requestToken(now, generation) {
    const fetchImpl = this.fetchImpl
    if (typeof fetchImpl !== 'function') throw new Error('当前运行环境不支持网络请求（fetch 不可用）。')
    if (!this.appId || !this.appSecret) throw new Error('QQ 机器人未配置 appId/appSecret，无法获取访问令牌。')
    let response
    try {
      response = await fetchImpl(this.tokenUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ appId: this.appId, clientSecret: this.appSecret }),
      })
    } catch {
      throw new Error('获取 QQ 访问令牌失败：网络连接异常。')
    }
    if (!response || typeof response !== 'object') throw new Error('获取 QQ 访问令牌失败：网络响应异常。')
    let data = null
    try {
      data = await response.json()
    } catch {
      data = null
    }
    if (!isOkStatus(response)) throw new Error(`获取 QQ 访问令牌失败（HTTP ${statusCode(response)}）。`)
    if (data && typeof data === 'object' && data.code !== undefined && data.code !== null) {
      const codeNumber = Number(data.code)
      if (Number.isFinite(codeNumber) && codeNumber !== 0) {
        throw new Error(`获取 QQ 访问令牌失败（错误码 ${codeNumber}）。`)
      }
    }
    const value = typeof data?.access_token === 'string' ? data.access_token.trim() : ''
    if (!value) throw new Error('获取 QQ 访问令牌失败：响应缺少 access_token。')
    const ttlSec = Number(data.expires_in)
    const ttlMs = Number.isFinite(ttlSec) && ttlSec > 0 ? Math.round(ttlSec * 1000) : 7_200_000
    const margin = Math.min(TOKEN_REFRESH_MARGIN_MS, Math.max(1_000, Math.floor(ttlMs / 2)))
    if (this.tokenGeneration === generation) {
      this.token = { value, expiresAt: now + ttlMs, refreshAt: now + ttlMs - margin }
    }
    return value
  }

  /** 401 之后强制刷新：清掉缓存与进行中的请求标记。 */
  invalidateToken() {
    this.token = null
    this.tokenPromise = null
    this.tokenGeneration += 1
  }

  /** 带鉴权请求；遇到 401 刷新一次 token 再重试。 */
  async _request(method, url, { body, label } = {}) {
    const fetchImpl = this.fetchImpl
    if (typeof fetchImpl !== 'function') throw new Error(`${label || '请求'}失败：当前运行环境不支持网络请求。`)
    const attempt = async (token) => {
      let response
      try {
        response = await fetchImpl(url, {
          method,
          headers: {
            'Content-Type': 'application/json',
            ...(token ? { Authorization: `QQBot ${token}` } : {}),
          },
          body: body === undefined ? undefined : JSON.stringify(body),
        })
      } catch {
        throw new Error(`${label || '请求'}失败：网络连接异常。`)
      }
      if (!response || typeof response !== 'object') throw new Error(`${label || '请求'}失败：网络响应异常。`)
      let data = null
      try {
        data = await response.json()
      } catch {
        data = null
      }
      return { response, data }
    }

    const token = await this.accessToken()
    let result = await attempt(token)
    if (statusCode(result.response) === 401) {
      this.invalidateToken()
      const fresh = await this.accessToken()
      result = await attempt(fresh)
    }
    if (!isOkStatus(result.response)) throw httpError(label || '请求', result.response, result.data)
    return result.data && typeof result.data === 'object' ? result.data : {}
  }

  /** GET /gateway，返回 WebSocket 接入地址。 */
  async gatewayUrl() {
    const data = await this._request('GET', `${this.apiBase}/gateway`, { label: '获取 QQ 网关地址' })
    const url = typeof data.url === 'string' ? data.url.trim() : ''
    if (!url) throw new Error('获取 QQ 网关地址失败：响应缺少 url。')
    return url
  }

  /** 单聊被动回复：msg_id + 递增 msg_seq。 */
  async sendC2C({ openid, content, msgId, msgSeq = 1 } = {}) {
    const target = String(openid == null ? '' : openid).trim()
    const text = String(content == null ? '' : content)
    if (!target) throw new Error('发送 QQ 单聊消息失败：openid 为空。')
    if (!text) throw new Error('发送 QQ 单聊消息失败：回复内容为空。')
    const data = await this._request('POST', `${this.apiBase}/v2/users/${encodeURIComponent(target)}/messages`, {
      body: buildPassiveBody(text, msgId, msgSeq),
      label: '发送 QQ 单聊消息',
    })
    return { ok: true, id: typeof data.id === 'string' ? data.id : '' }
  }

  /** 群聊被动回复：msg_id + 递增 msg_seq。 */
  async sendGroup({ groupOpenid, content, msgId, msgSeq = 1 } = {}) {
    const target = String(groupOpenid == null ? '' : groupOpenid).trim()
    const text = String(content == null ? '' : content)
    if (!target) throw new Error('发送 QQ 群消息失败：群 openid 为空。')
    if (!text) throw new Error('发送 QQ 群消息失败：回复内容为空。')
    const data = await this._request('POST', `${this.apiBase}/v2/groups/${encodeURIComponent(target)}/messages`, {
      body: buildPassiveBody(text, msgId, msgSeq),
      label: '发送 QQ 群消息',
    })
    return { ok: true, id: typeof data.id === 'string' ? data.id : '' }
  }

  /** 不含任何密钥的紧凑状态。 */
  status() {
    const now = this._clock()
    const valid = Boolean(this.token && now < this.token.expiresAt)
    return {
      hasToken: valid,
      expiresInSec: valid ? Math.max(0, Math.round((this.token.expiresAt - now) / 1000)) : 0,
      appIdSet: Boolean(this.appId),
    }
  }
}

function buildPassiveBody(content, msgId, msgSeq) {
  const body = { content, msg_type: 0 }
  const id = String(msgId == null ? '' : msgId).trim()
  if (id) body.msg_id = id
  const seq = Number(msgSeq)
  if (Number.isSafeInteger(seq) && seq >= 1) body.msg_seq = seq
  return body
}

/**
 * QQ 官方 WebSocket 网关：HELLO(10) -> identify(2) -> heartbeat(1) -> dispatch(0)。
 * 断线后按 1s/2s/4s…（封顶 30s）退避重连，最多 maxReconnect 次；stop() 幂等并清理定时器。
 */
export class QqBotGateway {
  constructor({
    api,
    intents,
    onEvent,
    WebSocketImpl = globalThis.WebSocket,
    logger = () => {},
    heartbeatMs = HEARTBEAT_DEFAULT_MS,
    maxReconnect = 8,
    // 下面两个仅供测试缩短退避，正式运行用默认值即可。
    reconnectBaseMs = RECONNECT_BASE_MS,
    reconnectMaxMs = RECONNECT_MAX_DELAY_MS,
  } = {}) {
    this.api = api || null
    this.intents = Number.isSafeInteger(Number(intents)) ? Number(intents) : buildIntentMask()
    this.onEvent = typeof onEvent === 'function' ? onEvent : () => {}
    this.WebSocketImpl = WebSocketImpl
    this.logger = typeof logger === 'function' ? logger : () => {}
    const heartbeat = Number(heartbeatMs)
    this.heartbeatMs = Number.isFinite(heartbeat) && heartbeat > 0 ? heartbeat : HEARTBEAT_DEFAULT_MS
    const reconnectLimit = Number(maxReconnect)
    this.maxReconnect = Number.isFinite(reconnectLimit) && reconnectLimit >= 0 ? Math.floor(reconnectLimit) : 8
    const base = Number(reconnectBaseMs)
    this.reconnectBaseMs = Number.isFinite(base) && base > 0 ? base : RECONNECT_BASE_MS
    const maxDelay = Number(reconnectMaxMs)
    this.reconnectMaxMs = Number.isFinite(maxDelay) && maxDelay > 0 ? maxDelay : RECONNECT_MAX_DELAY_MS

    this.state = 'stopped'
    this.socket = null
    this.seq = null
    this.lastEventAt = null
    this.reconnects = 0
    this.lastError = ''
    this.stopped = true
    this.heartbeatTimer = null
    this.reconnectTimer = null
  }

  /** 异步建立网关连接；重复调用是幂等的。 */
  async start() {
    if (this.state === 'connecting' || this.state === 'online' || this.state === 'reconnecting') return this.status()
    this.stopped = false
    this.reconnects = 0
    this.lastError = ''
    this._setState('connecting')
    try {
      await this._open()
    } catch (error) {
      this.lastError = safeErrorText(error)
      this._setState('error')
      this.stopped = true
      throw new Error(this.lastError)
    }
    return this.status()
  }

  /** 幂等停止：清理 socket、心跳与重连定时器。 */
  stop() {
    this.stopped = true
    this._stopHeartbeat()
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer)
      this.reconnectTimer = null
    }
    this._teardownSocket()
    this._setState('stopped')
    return this.status()
  }

  status() {
    return {
      state: this.state,
      lastEventAt: this.lastEventAt,
      seq: this.seq,
      reconnects: this.reconnects,
      lastError: this.lastError ? clampText(this.lastError, 200) : '',
    }
  }

  async _open() {
    if (this.stopped) return
    this._setState(this.reconnects > 0 ? 'reconnecting' : 'connecting')
    if (!this.api) throw new Error('QQ 网关缺少 API 客户端。')
    const url = await this.api.gatewayUrl()
    if (this.stopped) return
    if (typeof this.WebSocketImpl !== 'function') throw new Error('当前运行环境不支持 WebSocket，无法连接 QQ 网关。')
    const socket = new this.WebSocketImpl(String(url))
    this.socket = socket
    socket.onopen = () => {
      if (this.stopped || this.socket !== socket) return
      this.logger('QQ 网关已连接，等待 HELLO。')
    }
    socket.onmessage = (event) => {
      if (this.stopped || this.socket !== socket) return
      this._onMessage(event)
    }
    socket.onclose = () => {
      if (this.socket !== socket) return
      this._onDisconnect('QQ 网关连接已断开。')
    }
    socket.onerror = () => {
      if (this.stopped) return
      this.lastError = 'QQ 网关连接出错。'
    }
  }

  _onMessage(event) {
    const raw = typeof event === 'string' ? event : event && typeof event.data === 'string' ? event.data : ''
    if (!raw) return
    let payload = null
    try {
      payload = JSON.parse(raw)
    } catch {
      return
    }
    if (!payload || typeof payload !== 'object') return
    const op = Number(payload.op)
    const seq = Number(payload.s)
    if (payload.s !== undefined && payload.s !== null && Number.isFinite(seq)) this.seq = seq
    if (op === 10) {
      this._onHello(payload.d)
      return
    }
    if (op === 0) {
      this._onDispatch(payload)
      return
    }
    if (op === 7 || op === 9) {
      this._onDisconnect(op === 7 ? 'QQ 网关要求重连。' : 'QQ 网关会话已失效，准备重连。')
    }
    // op 11（心跳 ACK）等其余 op 忽略。
  }

  _onHello(data) {
    const interval = Number(data && data.heartbeat_interval)
    if (Number.isFinite(interval) && interval >= 10) this.heartbeatMs = Math.min(interval, HEARTBEAT_MAX_MS)
    this._startHeartbeat()
    this._identify().catch((error) => {
      this.lastError = safeErrorText(error)
      this.logger('QQ 网关 identify 失败，准备重连。')
      this._onDisconnect('QQ 网关身份认证失败。')
    })
  }

  async _identify() {
    const socket = this.socket
    if (!socket) throw new Error('QQ 网关未连接。')
    if (!this.api) throw new Error('QQ 网关缺少 API 客户端。')
    const token = await this.api.accessToken()
    if (this.stopped || this.socket !== socket) return
    socket.send(JSON.stringify({
      op: 2,
      d: {
        token: `QQBot ${token}`,
        intents: this.intents,
        shard: [0, 1],
        properties: {},
      },
    }))
  }

  _onDispatch(payload) {
    const type = typeof payload.t === 'string' ? payload.t : ''
    if (!type) return
    this.lastEventAt = Date.now()
    if (type === 'READY') {
      this.reconnects = 0
      this.lastError = ''
      this._setState('online')
    }
    const event = { type, data: payload.d, id: payload.id }
    try {
      const result = this.onEvent(event)
      if (result && typeof result.then === 'function') {
        result.then(undefined, (error) => this.logger(`QQ 网关事件处理失败：${safeErrorText(error)}`))
      }
    } catch (error) {
      this.logger(`QQ 网关事件处理失败：${safeErrorText(error)}`)
    }
  }

  _onDisconnect(reason) {
    if (this.stopped) return
    this._teardownSocket()
    this._stopHeartbeat()
    this.lastError = safeErrorText(reason || 'QQ 网关连接已断开。')
    this._setState('reconnecting')
    this.logger(this.lastError)
    if (this.reconnectTimer) return
    if (this.reconnects >= this.maxReconnect) {
      this.lastError = 'QQ 网关重连次数已达上限，通道已停止。'
      this._setState('error')
      this.logger(this.lastError)
      return
    }
    this.reconnects += 1
    const delay = Math.min(this.reconnectBaseMs * 2 ** (this.reconnects - 1), this.reconnectMaxMs)
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null
      if (this.stopped) return
      this._open().catch((error) => {
        this.lastError = safeErrorText(error)
        this._onDisconnect('QQ 网关重连失败。')
      })
    }, delay)
    if (typeof this.reconnectTimer.unref === 'function') this.reconnectTimer.unref()
  }

  _startHeartbeat() {
    this._stopHeartbeat()
    const tick = () => {
      if (this.stopped || !this.socket) return
      try {
        this.socket.send(JSON.stringify({ op: 1, d: this.seq }))
      } catch {
        this.lastError = '发送 QQ 网关心跳失败。'
      }
    }
    this.heartbeatTimer = setInterval(tick, this.heartbeatMs)
    if (typeof this.heartbeatTimer.unref === 'function') this.heartbeatTimer.unref()
  }

  _stopHeartbeat() {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer)
      this.heartbeatTimer = null
    }
  }

  _teardownSocket() {
    const socket = this.socket
    this.socket = null
    if (!socket) return
    try {
      socket.onopen = null
      socket.onmessage = null
      socket.onclose = null
      socket.onerror = null
    } catch {
      // 忽略：注入实现可能不允许改属性。
    }
    try {
      socket.close()
    } catch {
      // 已经断开时 close() 报错是正常的。
    }
  }

  _setState(state) {
    this.state = state
  }
}
