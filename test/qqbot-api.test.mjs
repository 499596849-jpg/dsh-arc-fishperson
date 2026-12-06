/**
 * lib/qqbot-api.mjs 的离线测试：假 fetch / 假 WebSocket，不访问真实网络、不用真实凭据。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  QQ_API_BASE,
  QQ_TOKEN_URL,
  INTENT,
  buildIntentMask,
  QqBotApi,
  QqBotGateway,
} from '../lib/qqbot-api.mjs'

const API_BASE = 'https://api.test.local'
const TOKEN_URL = 'https://token.test.local/getAppAccessToken'

function jsonResponse(body, status = 200) {
  return {
    status,
    ok: status >= 200 && status < 300,
    async json() {
      return body
    },
  }
}

function tokenResponse(token, expiresIn = 7200) {
  return jsonResponse({ access_token: token, expires_in: expiresIn })
}

function makeFetch(handler) {
  const calls = []
  const fetchImpl = async (url, options = {}) => {
    const call = { url: String(url), options: options || {} }
    calls.push(call)
    return handler(call, calls.length - 1)
  }
  return { fetchImpl, calls }
}

function makeApi(handler, { start = 1_000_000, appId = 'test-app-id', appSecret = 'test-app-secret' } = {}) {
  const clock = { value: start }
  const { fetchImpl, calls } = makeFetch(handler)
  const api = new QqBotApi({
    appId,
    appSecret,
    apiBase: API_BASE,
    tokenUrl: TOKEN_URL,
    fetchImpl,
    now: () => clock.value,
  })
  return { api, calls, clock }
}

const isTokenCall = (call) => call.url.includes('getAppAccessToken')

// ---- intent 掩码 -----------------------------------------------------------

test('INTENT / buildIntentMask：默认两条消息事件，未知名称忽略', () => {
  assert.equal(INTENT.GUILDS, 1 << 0)
  assert.equal(INTENT.C2C_MESSAGE_CREATE, 1 << 25)
  assert.equal(INTENT.GROUP_AT_MESSAGE_CREATE, 1 << 30)
  assert.equal(buildIntentMask(), (1 << 25) | (1 << 30))
  assert.equal(buildIntentMask([]), (1 << 25) | (1 << 30))
  assert.equal(buildIntentMask(['C2C_MESSAGE_CREATE', 'NOT_A_REAL_EVENT']), 1 << 25)
  assert.equal(buildIntentMask(['GUILDS']), 1)
  assert.equal(buildIntentMask(['NOT_A_REAL_EVENT']), 0)
})

// ---- access_token ----------------------------------------------------------

test('accessToken：缓存到过期前 60 秒，过期窗口内自动刷新', async () => {
  let tokenCalls = 0
  const { api, calls, clock } = makeApi(() => {
    tokenCalls += 1
    return tokenResponse(`tok-${tokenCalls}`)
  })

  assert.equal(await api.accessToken(), 'tok-1')
  assert.equal(await api.accessToken(), 'tok-1')
  assert.equal(tokenCalls, 1)

  // 请求体与请求方式
  assert.equal(calls[0].url, TOKEN_URL)
  assert.equal(calls[0].options.method, 'POST')
  assert.deepEqual(JSON.parse(calls[0].options.body), {
    appId: 'test-app-id',
    clientSecret: 'test-app-secret',
  })

  // status 不带密钥，且剩余时间合理
  const status = api.status()
  assert.equal(status.hasToken, true)
  assert.equal(status.appIdSet, true)
  assert.ok(status.expiresInSec > 7100 && status.expiresInSec <= 7200)
  assert.equal(JSON.stringify(status).includes('test-app-secret'), false)
  assert.equal(JSON.stringify(status).includes('tok-1'), false)

  // 距离过期 61 秒：仍在缓存
  clock.value += (7200 - 61) * 1000
  assert.equal(await api.accessToken(), 'tok-1')
  assert.equal(tokenCalls, 1)

  // 距离过期 59 秒：进入刷新窗口
  clock.value += 2 * 1000
  assert.equal(await api.accessToken(), 'tok-2')
  assert.equal(tokenCalls, 2)
})

test('accessToken：并发调用只请求一次', async () => {
  let tokenCalls = 0
  let resolveFetch = null
  const gate = new Promise((resolve) => {
    resolveFetch = resolve
  })
  const fetchImpl = () => {
    tokenCalls += 1
    return gate
  }
  const api = new QqBotApi({ appId: 'a', appSecret: 'b', fetchImpl, now: () => 1000 })
  const first = api.accessToken()
  const second = api.accessToken()
  assert.equal(tokenCalls, 1)
  resolveFetch(tokenResponse('shared-token'))
  assert.deepEqual(await Promise.all([first, second]), ['shared-token', 'shared-token'])
})

test('accessToken：失败是中文短错误，且不带 appSecret', async () => {
  const fetchImpl = async () => {
    throw new Error('network boom test-app-secret')
  }
  const api = new QqBotApi({ appId: 'id', appSecret: 'test-app-secret', fetchImpl, now: () => 1 })
  await assert.rejects(
    () => api.accessToken(),
    (error) => {
      assert.match(error.message, /获取 QQ 访问令牌失败/)
      assert.equal(error.message.includes('test-app-secret'), false)
      return true
    },
  )
  assert.equal(api.status().hasToken, false)

  const { api: httpErrorApi } = makeApi(() => jsonResponse({ code: 1 }, 500))
  await assert.rejects(() => httpErrorApi.accessToken(), /获取 QQ 访问令牌失败/)
})

test('invalidateToken：清缓存后下次强制刷新', async () => {
  let tokenCalls = 0
  const { api } = makeApi(() => {
    tokenCalls += 1
    return tokenResponse(`T-${tokenCalls}`)
  })
  assert.equal(await api.accessToken(), 'T-1')
  api.invalidateToken()
  assert.equal(api.status().hasToken, false)
  assert.equal(await api.accessToken(), 'T-2')
  assert.equal(tokenCalls, 2)
})

// ---- HTTP 业务请求 ---------------------------------------------------------

test('gatewayUrl：带 QQBot token；401 后刷新 token 重试一次', async () => {
  let tokenCalls = 0
  let gatewayCalls = 0
  const { api, calls } = makeApi((call) => {
    if (isTokenCall(call)) {
      tokenCalls += 1
      return tokenResponse(`T-${tokenCalls}`)
    }
    gatewayCalls += 1
    if (gatewayCalls === 1) return jsonResponse({ code: 11241, message: 'invalid token' }, 401)
    return jsonResponse({ url: 'wss://gateway.test' })
  })

  assert.equal(await api.gatewayUrl(), 'wss://gateway.test')
  assert.equal(tokenCalls, 2)
  const gatewayAuth = calls.filter((call) => call.url.endsWith('/gateway')).map((call) => call.options.headers.Authorization)
  assert.deepEqual(gatewayAuth, ['QQBot T-1', 'QQBot T-2'])
  assert.equal(calls.filter((call) => call.url.endsWith('/gateway'))[0].url, `${API_BASE}/gateway`)
})

test('sendC2C / sendGroup：URL、鉴权与被动回复字段正确', async () => {
  const { api, calls } = makeApi((call) => {
    if (isTokenCall(call)) return tokenResponse('T-1')
    return jsonResponse({ id: 'sent-id', timestamp: 1 })
  })

  const c2c = await api.sendC2C({ openid: 'user-openid', content: '你好', msgId: 'msg-1', msgSeq: 2 })
  assert.deepEqual(c2c, { ok: true, id: 'sent-id' })
  const c2cCall = calls.at(-1)
  assert.equal(c2cCall.url, `${API_BASE}/v2/users/user-openid/messages`)
  assert.equal(c2cCall.options.method, 'POST')
  assert.equal(c2cCall.options.headers.Authorization, 'QQBot T-1')
  assert.deepEqual(JSON.parse(c2cCall.options.body), {
    content: '你好',
    msg_type: 0,
    msg_id: 'msg-1',
    msg_seq: 2,
  })

  const group = await api.sendGroup({ groupOpenid: 'group-openid', content: '在', msgId: 'msg-2' })
  assert.equal(group.ok, true)
  const groupCall = calls.at(-1)
  assert.equal(groupCall.url, `${API_BASE}/v2/groups/group-openid/messages`)
  assert.deepEqual(JSON.parse(groupCall.options.body), {
    content: '在',
    msg_type: 0,
    msg_id: 'msg-2',
    msg_seq: 1,
  })
})

test('sendC2C：401 后刷新 token 重试成功后返回 ok', async () => {
  let tokenCalls = 0
  let sendCalls = 0
  const { api, calls } = makeApi((call) => {
    if (isTokenCall(call)) {
      tokenCalls += 1
      return tokenResponse(`T-${tokenCalls}`)
    }
    sendCalls += 1
    if (sendCalls === 1) return jsonResponse({ code: 11241 }, 401)
    return jsonResponse({ id: 'ok-id' })
  })

  const result = await api.sendC2C({ openid: 'u', content: 'hi', msgId: 'm', msgSeq: 1 })
  assert.equal(result.ok, true)
  assert.equal(tokenCalls, 2)
  assert.equal(sendCalls, 2)
  const sendAuth = calls.filter((call) => call.url.includes('/v2/users/')).map((call) => call.options.headers.Authorization)
  assert.deepEqual(sendAuth, ['QQBot T-1', 'QQBot T-2'])
})

test('业务失败：错误消息只有中文短句，不泄露 token / 正文之外的凭据', async () => {
  const { api } = makeApi((call) => {
    if (isTokenCall(call)) return tokenResponse('secret-token-value')
    return jsonResponse({ code: 50001, message: 'secret-token-value' }, 500)
  })
  await assert.rejects(
    () => api.sendC2C({ openid: 'u', content: 'hi', msgId: 'm' }),
    (error) => {
      assert.match(error.message, /发送 QQ 单聊消息失败/)
      assert.equal(error.message.includes('secret-token-value'), false)
      assert.equal(error.message.includes('appSecret'), false)
      return true
    },
  )
  await assert.rejects(() => api.sendC2C({ openid: '', content: 'hi', msgId: 'm' }), /openid 为空/)
  await assert.rejects(() => api.sendGroup({ groupOpenid: 'g', content: '', msgId: 'm' }), /回复内容为空/)
})

// ---- WebSocket 网关 --------------------------------------------------------

class FakeWebSocket {
  static instances = []

  static reset() {
    FakeWebSocket.instances = []
  }

  constructor(url) {
    this.url = String(url)
    this.sent = []
    this.closed = false
    this.onopen = null
    this.onmessage = null
    this.onclose = null
    this.onerror = null
    FakeWebSocket.instances.push(this)
    queueMicrotask(() => {
      if (!this.closed && typeof this.onopen === 'function') this.onopen({})
    })
  }

  send(data) {
    if (this.closed) throw new Error('socket closed')
    this.sent.push(String(data))
  }

  close() {
    if (this.closed) return
    this.closed = true
    this._fireClose()
  }

  emit(payload) {
    if (this.closed || typeof this.onmessage !== 'function') return
    this.onmessage({ data: typeof payload === 'string' ? payload : JSON.stringify(payload) })
  }

  drop() {
    if (this.closed) return
    this.closed = true
    this._fireClose()
  }

  _fireClose() {
    if (typeof this.onclose === 'function') this.onclose({ code: 1006 })
  }
}

function makeFakeGatewayApi({ url = 'wss://gateway.test', token = 'gw-token' } = {}) {
  return {
    urlCalls: 0,
    tokenCalls: 0,
    async gatewayUrl() {
      this.urlCalls += 1
      return url
    },
    async accessToken() {
      this.tokenCalls += 1
      return token
    },
  }
}

const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms))
const identifyOf = (socket) => JSON.parse(socket.sent[0])

test('网关：HELLO -> identify -> READY -> dispatch -> 心跳，stop 清定时器', async (t) => {
  FakeWebSocket.reset()
  const events = []
  const logs = []
  const api = makeFakeGatewayApi()
  const gateway = new QqBotGateway({
    api,
    intents: buildIntentMask(['C2C_MESSAGE_CREATE']),
    onEvent: (event) => events.push(event),
    WebSocketImpl: FakeWebSocket,
    heartbeatMs: 20,
    logger: (line) => logs.push(line),
  })
  t.after(() => gateway.stop())

  await gateway.start()
  assert.equal(FakeWebSocket.instances.length, 1)
  const socket = FakeWebSocket.instances.at(-1)
  assert.equal(socket.url, 'wss://gateway.test')
  assert.equal(gateway.status().state, 'connecting')

  socket.emit({ op: 10, d: { heartbeat_interval: 25 } })
  await tick(5)
  assert.equal(gateway.status().state, 'connecting')
  const identify = identifyOf(socket)
  assert.equal(identify.op, 2)
  assert.equal(identify.d.token, 'QQBot gw-token')
  assert.equal(identify.d.intents, 1 << 25)
  assert.deepEqual(identify.d.shard, [0, 1])

  socket.emit({ op: 0, s: 1, t: 'READY', d: {} })
  assert.equal(gateway.status().state, 'online')
  assert.equal(gateway.status().seq, 1)
  assert.equal(events[0].type, 'READY')
  assert.ok(gateway.status().lastEventAt > 0)

  socket.emit({ op: 0, s: 2, t: 'C2C_MESSAGE_CREATE', id: 'event-1', d: { content: 'hi' } })
  await tick(5)
  assert.equal(gateway.status().seq, 2)
  const dispatched = events.find((event) => event.type === 'C2C_MESSAGE_CREATE')
  assert.equal(dispatched.id, 'event-1')
  assert.deepEqual(dispatched.data, { content: 'hi' })

  await tick(60)
  const heartbeats = socket.sent.map((line) => JSON.parse(line)).filter((payload) => payload.op === 1)
  assert.ok(heartbeats.length >= 1)
  assert.equal(heartbeats.at(-1).d, 2)

  gateway.stop()
  assert.equal(gateway.status().state, 'stopped')
  const sentAfterStop = socket.sent.length
  await tick(60)
  assert.equal(socket.sent.length, sentAfterStop)
  assert.equal(gateway.status().seq, 2)
})

test('网关：断线按退避重连，超过 maxReconnect 进入 error', async (t) => {
  FakeWebSocket.reset()
  const api = makeFakeGatewayApi()
  const gateway = new QqBotGateway({
    api,
    onEvent: () => {},
    WebSocketImpl: FakeWebSocket,
    reconnectBaseMs: 5,
    reconnectMaxMs: 20,
    maxReconnect: 1,
  })
  t.after(() => gateway.stop())

  await gateway.start()
  assert.equal(FakeWebSocket.instances.length, 1)
  FakeWebSocket.instances.at(-1).drop()
  assert.equal(gateway.status().state, 'reconnecting')
  assert.equal(gateway.status().reconnects, 1)
  assert.match(gateway.status().lastError, /断开/)

  await tick(40)
  assert.equal(FakeWebSocket.instances.length, 2)

  FakeWebSocket.instances.at(-1).drop()
  assert.equal(gateway.status().state, 'error')
  assert.match(gateway.status().lastError, /上限/)
  assert.equal(gateway.status().reconnects, 1)
})

test('网关：start 幂等；网关地址获取失败进入 error', async (t) => {
  FakeWebSocket.reset()
  const api = makeFakeGatewayApi()
  const gateway = new QqBotGateway({ api, onEvent: () => {}, WebSocketImpl: FakeWebSocket })
  t.after(() => gateway.stop())

  await gateway.start()
  await gateway.start()
  assert.equal(api.urlCalls, 1)
  assert.equal(FakeWebSocket.instances.length, 1)

  const badApi = {
    async gatewayUrl() {
      throw new Error('获取 QQ 网关地址失败：网络连接异常。')
    },
    async accessToken() {
      return 'x'
    },
  }
  const badGateway = new QqBotGateway({ api: badApi, onEvent: () => {}, WebSocketImpl: FakeWebSocket })
  await assert.rejects(() => badGateway.start(), /网关/)
  assert.equal(badGateway.status().state, 'error')
  assert.match(badGateway.status().lastError, /网关/)
  badGateway.stop()
})

test('网关：事件处理异常不影响心跳与状态', async (t) => {
  FakeWebSocket.reset()
  const logs = []
  const api = makeFakeGatewayApi()
  const gateway = new QqBotGateway({
    api,
    onEvent: () => {
      throw new Error('handler boom')
    },
    WebSocketImpl: FakeWebSocket,
    logger: (line) => logs.push(line),
  })
  t.after(() => gateway.stop())

  await gateway.start()
  const socket = FakeWebSocket.instances.at(-1)
  socket.emit({ op: 10, d: { heartbeat_interval: 50 } })
  await tick(5)
  socket.emit({ op: 0, s: 3, t: 'GROUP_AT_MESSAGE_CREATE', id: 'e-3', d: {} })
  assert.equal(gateway.status().seq, 3)
  assert.equal(gateway.status().state, 'connecting')
  assert.ok(logs.some((line) => line.includes('事件处理失败')))
})

test('sandbox=true 时（未显式传 apiBase）走 QQ 沙箱域名', async () => {
  const calls = []
  const fetchImpl = async (url) => {
    calls.push(String(url))
    if (String(url).includes('getAppAccessToken')) return tokenResponse('T-1')
    return jsonResponse({ url: 'wss://sandbox.gateway.test' })
  }
  const api = new QqBotApi({ appId: 'a', appSecret: 'b', sandbox: true, fetchImpl, now: () => 1 })
  assert.equal(await api.gatewayUrl(), 'wss://sandbox.gateway.test')
  assert.equal(calls.at(-1), 'https://sandbox.api.sgroup.qq.com/gateway')

  const explicitCalls = []
  const explicitFetch = async (url) => {
    explicitCalls.push(String(url))
    if (String(url).includes('getAppAccessToken')) return tokenResponse('T-1')
    return jsonResponse({ url: 'wss://explicit.gateway.test' })
  }
  const explicit = new QqBotApi({ appId: 'a', appSecret: 'b', apiBase: API_BASE, sandbox: true, fetchImpl: explicitFetch, now: () => 1 })
  await explicit.gatewayUrl()
  assert.equal(explicitCalls.at(-1), `${API_BASE}/gateway`)
})

// ---- 常量 ----------------------------------------------------------------

test('导出的默认地址常量符合约定', () => {
  assert.equal(QQ_API_BASE, 'https://api.sgroup.qq.com')
  assert.equal(QQ_TOKEN_URL, 'https://bots.qq.com/app/getAppAccessToken')
})
