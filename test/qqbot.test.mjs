/**
 * lib/qqbot.mjs 的离线测试：假 api / 假 gateway，不访问真实网络、不用真实凭据。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { QqBotChannel, isQuietHour } from '../lib/qqbot.mjs'

// 上海时间 2026-12-06 14:00（非静默）；另一个是上海 23:30（静默）。
const NOON = Date.parse('2026-12-06T06:00:00.000Z')
const QUIET_TIME = Date.parse('2026-12-06T15:30:00.000Z')

function baseConfig(overrides = {}) {
  return {
    enabled: true,
    appId: 'fake-app-id',
    appSecret: 'fake-app-secret',
    sandbox: true,
    allowlist: { users: ['u1'], groups: ['g1'] },
    pendingLimit: 5,
    quietStart: 23,
    quietEnd: 8,
    dailyReplyBudget: 5,
    minReplyIntervalMs: 0,
    maxReplyChars: 600,
    maxHistoryPerContact: 30,
    humanize: false,
    shareToSharedMemory: false,
    model: {},
    ...overrides,
  }
}

function makeFakeApi() {
  return {
    sent: [],
    async sendC2C(payload) {
      this.sent.push({ kind: 'c2c', ...payload })
      return { ok: true, id: `sent-${this.sent.length}` }
    },
    async sendGroup(payload) {
      this.sent.push({ kind: 'group', ...payload })
      return { ok: true, id: `sent-${this.sent.length}` }
    },
  }
}

function c2cEvent(msgId, content, openid = 'u1', eventId) {
  return {
    type: 'C2C_MESSAGE_CREATE',
    id: eventId === undefined ? `event-${msgId}` : eventId,
    data: { id: msgId, content, author: { user_openid: openid, username: '小美' } },
  }
}

function groupEvent(msgId, content, groupId = 'g1', eventId) {
  return {
    type: 'GROUP_AT_MESSAGE_CREATE',
    id: eventId === undefined ? `event-${msgId}` : eventId,
    data: {
      id: msgId,
      content,
      group_openid: groupId,
      author: { member_openid: 'member-1', member_name: '阿星' },
    },
  }
}

function makeDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qqbot-channel-test-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}

/** 造一个通道；默认全部依赖都是假的。 */
function setup(t, options = {}) {
  const dir = options.dir || makeDir(t)
  const clock = { value: options.now === undefined ? NOON : options.now }
  const api = options.api || makeFakeApi()
  const generated = []
  const config = baseConfig(options.config || {})
  const generate = typeof options.generate === 'function'
    ? options.generate
    : async (input) => {
      generated.push(input)
      return '好嘞'
    }
  const channel = new QqBotChannel({
    config,
    dataDir: dir,
    api,
    generate,
    buildSystemPrompt: options.buildSystemPrompt || (async () => 'SYS'),
    logger: options.logger || (() => {}),
    now: () => clock.value,
    generateTimeoutMs: options.generateTimeoutMs,
    onSummarize: options.onSummarize,
  })
  return { dir, clock, api, channel, config, generated }
}

// ---- 静默时段 --------------------------------------------------------------

test('isQuietHour：支持跨午夜，start === end 视为不静默', () => {
  assert.equal(isQuietHour(23, 23, 8), true)
  assert.equal(isQuietHour(0, 23, 8), true)
  assert.equal(isQuietHour(7, 23, 8), true)
  assert.equal(isQuietHour(8, 23, 8), false)
  assert.equal(isQuietHour(12, 23, 8), false)
  assert.equal(isQuietHour(12, 8, 23), true)
  assert.equal(isQuietHour(23, 8, 23), false)
  assert.equal(isQuietHour(8, 8, 8), false)
  assert.equal(isQuietHour(Number.NaN, 23, 8), false)
  assert.equal(isQuietHour(25, 23, 8), true) // 24 小时循环兜底
})

// ---- 许可名单 / pending ----------------------------------------------------

test('名单外只记 pending、不回复；allow() 后移出 pending 且只改内存配置', async (t) => {
  const { channel, api, dir } = setup(t)

  const first = await channel.handleEvent(c2cEvent('m1', '在吗', 'stranger'))
  assert.equal(first.replied, false)
  assert.equal(first.reason, 'pending')
  assert.equal(api.sent.length, 0)
  assert.equal(channel.status().pendingCount, 1)
  const entry = channel.pending().users[0]
  assert.equal(entry.id, 'stranger')
  assert.equal(entry.name, '小美')
  assert.equal(entry.firstSeenAt, NOON)
  assert.equal(entry.lastMessageAt, NOON)
  assert.ok(fs.existsSync(path.join(dir, 'qqbot', 'state.json')))

  // 同一个人再来一条：只更新 lastMessageAt，不新增条目
  await channel.handleEvent(c2cEvent('m2', '喂', 'stranger'))
  assert.equal(channel.pending().users.length, 1)
  assert.equal(channel.pending().users[0].lastMessageAt, NOON)

  // 群也进对应 bucket
  await channel.handleEvent(groupEvent('gm1', '在吗', 'stranger-group'))
  assert.equal(channel.pending().groups[0].id, 'stranger-group')

  const allowed = channel.allow({ kind: 'user', id: 'stranger', action: 'allow' })
  assert.equal(allowed.ok, true)
  assert.ok(allowed.allowlist.users.includes('stranger'))
  assert.equal(channel.pending().users.length, 0)
  assert.ok(channel.config.allowlist.users.includes('stranger'))

  assert.equal(channel.allow({ kind: 'robot', id: 'x', action: 'allow' }).ok, false)
  assert.equal(channel.allow({ kind: 'user', id: '', action: 'allow' }).ok, false)
  assert.equal(channel.allow({ kind: 'user', id: 'x', action: 'nope' }).ok, false)
  const denied = channel.allow({ kind: 'group', id: 'g1', action: 'deny' })
  assert.equal(denied.ok, true)
  assert.equal(denied.allowlist.groups.includes('g1'), false)
})

test('pending 总数受 pendingLimit 限制', async (t) => {
  const { channel } = setup(t, { config: { pendingLimit: 2 } })
  await channel.handleEvent(c2cEvent('a1', 'hi', 'x1'))
  await channel.handleEvent(c2cEvent('a2', 'hi', 'x2'))
  await channel.handleEvent(c2cEvent('a3', 'hi', 'x3'))
  assert.equal(channel.pending().users.length, 2)
  assert.equal(channel.status().pendingCount, 2)
})

// ---- 正常回复 --------------------------------------------------------------

test('许可名单内回复：generate 入参、msgId+msgSeq、historyOf、状态与落盘', async (t) => {
  const { channel, api, generated, dir } = setup(t)

  const first = await channel.handleEvent(c2cEvent('m1', '在吗'))
  assert.equal(first.handled, true)
  assert.equal(first.replied, true)
  assert.equal(first.msgSeq, 1)
  assert.equal(api.sent.length, 1)
  const sent = api.sent[0]
  assert.equal(sent.kind, 'c2c')
  assert.equal(sent.openid, 'u1')
  assert.equal(sent.msgId, 'm1')
  assert.equal(sent.msgSeq, 1)
  assert.equal(sent.content, '好嘞')

  // generate 入参：只有 system / history / text，history 不含当前这条
  assert.deepEqual(Object.keys(generated[0]).sort(), ['history', 'system', 'text'])
  assert.equal(generated[0].system, 'SYS')
  assert.equal(generated[0].text, '在吗')
  assert.deepEqual(generated[0].history, [])

  const history = channel.historyOf('u1')
  assert.deepEqual(history.map((item) => item.role), ['user', 'assistant'])
  assert.equal(history[0].text, '在吗')
  assert.equal(history[1].text, '好嘞')
  assert.ok(history[0].at > 0)
  assert.deepEqual(channel.historyOf('nobody'), [])

  const second = await channel.handleEvent(c2cEvent('m2', '再问'))
  assert.equal(second.replied, true)
  assert.equal(api.sent[1].msgSeq, 2)
  assert.deepEqual(generated[1].history.map((item) => item.role), ['user', 'assistant'])
  assert.equal(generated[1].history[0].text, '在吗')
  assert.equal(generated[1].history[1].text, '好嘞')
  assert.equal(generated[1].text, '再问')

  const status = channel.status()
  assert.deepEqual(status.today, { date: '2026-12-06', replies: 2, budget: 5 })
  assert.equal(status.lastMessageAt, NOON)
  assert.equal(status.pendingCount, 0)
  assert.equal(status.quiet, false)
  assert.equal(status.enabled, true)
  assert.equal(status.running, false)
  assert.equal(status.sandbox, true)
  assert.equal(JSON.stringify(status).includes('fake-app-secret'), false)

  const diskHistory = JSON.parse(fs.readFileSync(path.join(dir, 'qqbot', 'history.json'), 'utf8'))
  assert.equal(diskHistory.version, 1)
  assert.equal(diskHistory.contacts.u1.kind, 'user')
  assert.deepEqual(
    diskHistory.contacts.u1.messages.map((item) => item.role),
    ['user', 'assistant', 'user', 'assistant'],
  )
  const diskState = JSON.parse(fs.readFileSync(path.join(dir, 'qqbot', 'state.json'), 'utf8'))
  assert.equal(diskState.version, 1)
  assert.equal(diskState.day.replies, 2)
  assert.equal(diskState.msgSeq, 2)
})

test('群消息走 sendGroup，被动回复带 msgId + msgSeq', async (t) => {
  const { channel, api } = setup(t)
  const result = await channel.handleEvent(groupEvent('gm1', '在吗'))
  assert.equal(result.replied, true)
  assert.equal(api.sent.length, 1)
  assert.equal(api.sent[0].kind, 'group')
  assert.equal(api.sent[0].groupOpenid, 'g1')
  assert.equal(api.sent[0].msgId, 'gm1')
  assert.equal(api.sent[0].msgSeq, 1)
})

// ---- 静默 / 预算 / 间隔 ----------------------------------------------------

test('静默时段不回复但记录最后消息时间，过了静默可以回复', async (t) => {
  const { channel, api, clock } = setup(t, { now: QUIET_TIME })
  const result = await channel.handleEvent(c2cEvent('m1', '睡了没'))
  assert.equal(result.replied, false)
  assert.equal(result.reason, 'quiet')
  assert.equal(api.sent.length, 0)
  assert.equal(channel.status().quiet, true)
  assert.equal(channel.status().lastMessageAt, QUIET_TIME)
  assert.deepEqual(channel.historyOf('u1').map((item) => item.text), ['睡了没'])

  clock.value = NOON
  const later = await channel.handleEvent(c2cEvent('m2', '现在呢'))
  assert.equal(later.replied, true)
  assert.equal(channel.status().quiet, false)
})

test('每日预算按上海日期计数，耗尽不回复，次日恢复', async (t) => {
  const { channel, api, clock } = setup(t, {
    config: { dailyReplyBudget: 1, allowlist: { users: ['u1', 'u2'], groups: [] } },
  })

  const first = await channel.handleEvent(c2cEvent('m1', '在吗', 'u1'))
  assert.equal(first.replied, true)
  const second = await channel.handleEvent(c2cEvent('m2', '在吗', 'u2'))
  assert.equal(second.replied, false)
  assert.equal(second.reason, 'budget')
  assert.equal(api.sent.length, 1)
  assert.deepEqual(channel.status().today, { date: '2026-12-06', replies: 1, budget: 1 })

  // 跨日后预算重置（上海日期）
  clock.value += 24 * 3600_000
  const nextDay = await channel.handleEvent(c2cEvent('m3', '今天呢', 'u1'))
  assert.equal(nextDay.replied, true)
  assert.deepEqual(channel.status().today, { date: '2026-12-07', replies: 1, budget: 1 })
})

test('同一联系人最小回复间隔内不连发', async (t) => {
  const { channel, api, clock } = setup(t, { config: { minReplyIntervalMs: 1000 } })
  await channel.handleEvent(c2cEvent('m1', '在吗'))
  const blocked = await channel.handleEvent(c2cEvent('m2', '在吗在吗'))
  assert.equal(blocked.replied, false)
  assert.equal(blocked.reason, 'interval')
  assert.equal(api.sent.length, 1)

  clock.value += 1000
  const later = await channel.handleEvent(c2cEvent('m3', '现在呢'))
  assert.equal(later.replied, true)
})

// ---- 去重 ------------------------------------------------------------------

test('同一 msgId / eventId 只处理一次（LRU）', async (t) => {
  const { channel, api } = setup(t)
  const first = await channel.handleEvent(c2cEvent('m1', '在吗'))
  assert.equal(first.replied, true)

  const sameMsg = await channel.handleEvent(c2cEvent('m1', '在吗', 'u1', 'event-other'))
  assert.equal(sameMsg.reason, 'duplicate')
  const sameEvent = await channel.handleEvent(c2cEvent('m1-other', '在吗', 'u1', 'event-m1'))
  assert.equal(sameEvent.reason, 'duplicate')
  assert.equal(api.sent.length, 1)

  // seen 持久化，重启后仍然去重
  const another = new QqBotChannel({
    config: channel.config,
    dataDir: path.dirname(path.dirname(channel.historyPath)),
    api,
    generate: async () => '好',
    now: () => NOON,
  })
  const afterRestart = await another.handleEvent(c2cEvent('m1', '在吗', 'u1', 'event-new'))
  assert.equal(afterRestart.reason, 'duplicate')
  assert.equal(api.sent.length, 1)
})

test('去重 LRU 最多保留 500 条', (t) => {
  const dir = makeDir(t)
  const qqDir = path.join(dir, 'qqbot')
  fs.mkdirSync(qqDir, { recursive: true })
  const seen = Array.from({ length: 600 }, (_, index) => `msg:old-${index}`)
  fs.writeFileSync(path.join(qqDir, 'state.json'), JSON.stringify({
    version: 1,
    day: { date: '2026-12-06', replies: 0 },
    lastReplyAt: {},
    pending: { users: {}, groups: {} },
    seen,
    msgSeq: 0,
  }))
  const channel = new QqBotChannel({
    config: baseConfig(),
    dataDir: dir,
    api: makeFakeApi(),
    generate: async () => '好',
    now: () => NOON,
  })
  assert.equal(channel.state.seen.length, 500)
  assert.equal(channel.state.seen[0], 'msg:old-100')
  assert.equal(channel.state.seen.at(-1), 'msg:old-599')
  assert.equal(channel._seen.size, 500)
})

// ---- 生成失败 / 超时 / 空回复 / 内容清洗 -----------------------------------

test('generate 抛错或超时都不发送、不重试，错误是短句', async (t) => {
  const failing = setup(t, {
    generate: async () => {
      throw new Error('model boom：QQ 正文不该进 lastError')
    },
  })
  const first = await failing.channel.handleEvent(c2cEvent('m1', '在吗'))
  assert.equal(first.replied, false)
  assert.equal(first.reason, 'generate-failed')
  assert.equal(failing.api.sent.length, 0)
  const lastError = failing.channel.status().lastError
  assert.ok(lastError.length > 0)
  assert.equal(lastError.includes('QQ 正文不该进 lastError'), false)
  assert.equal(lastError.includes('model boom'), false)
  // 同一条消息不会重试
  await failing.channel.handleEvent(c2cEvent('m1', '在吗'))
  assert.equal(failing.api.sent.length, 0)

  const hanging = setup(t, { generate: () => new Promise(() => {}), generateTimeoutMs: 40 })
  const timedOut = await hanging.channel.handleEvent(c2cEvent('m2', '在吗'))
  assert.equal(timedOut.replied, false)
  assert.equal(timedOut.reason, 'generate-failed')
  assert.equal(hanging.api.sent.length, 0)
  assert.match(hanging.channel.status().lastError, /超时/)
})

test('空回复不发；回复先 scrub 凭据再截断到 maxReplyChars', async (t) => {
  const empty = setup(t, { generate: async () => '   ' })
  const emptyResult = await empty.channel.handleEvent(c2cEvent('m1', '在吗'))
  assert.equal(emptyResult.replied, false)
  assert.equal(emptyResult.reason, 'empty-reply')
  assert.equal(empty.api.sent.length, 0)

  const long = `凭据：sk-${'a'.repeat(24)}。${'啊'.repeat(200)}`
  const scrubbed = setup(t, {
    generate: async () => long,
    config: { maxReplyChars: 60 },
  })
  const result = await scrubbed.channel.handleEvent(c2cEvent('m1', '在吗'))
  assert.equal(result.replied, true)
  const content = scrubbed.api.sent[0].content
  assert.equal(content.includes('sk-aaa'), false)
  assert.ok(content.includes('[凭据已隐去]'))
  assert.ok(content.length <= 60)
})

// ---- 损坏文件恢复 ----------------------------------------------------------

test('损坏的 history/state 先备份 .bad-<ts> 再从空开始，日志不打印正文', async (t) => {
  const dir = makeDir(t)
  const qqDir = path.join(dir, 'qqbot')
  fs.mkdirSync(qqDir, { recursive: true })
  fs.writeFileSync(path.join(qqDir, 'history.json'), '{ 坏掉的 json')
  fs.writeFileSync(path.join(qqDir, 'state.json'), '[]')

  const logs = []
  const channel = new QqBotChannel({
    config: baseConfig(),
    dataDir: dir,
    api: makeFakeApi(),
    generate: async () => '好',
    buildSystemPrompt: async () => '',
    logger: (line) => logs.push(line),
    now: () => NOON,
  })
  assert.deepEqual(channel.pending(), { users: [], groups: [] })
  assert.deepEqual(channel.historyOf('u1'), [])
  const backups = fs.readdirSync(qqDir).filter((name) => name.includes('.bad-'))
  assert.equal(backups.length, 2)

  const result = await channel.handleEvent(c2cEvent('m1', '在吗'))
  assert.equal(result.replied, true)
  assert.ok(fs.existsSync(path.join(qqDir, 'history.json')))
  assert.ok(fs.existsSync(path.join(qqDir, 'state.json')))
  const diskHistory = JSON.parse(fs.readFileSync(path.join(qqDir, 'history.json'), 'utf8'))
  assert.equal(diskHistory.contacts.u1.messages.length, 2)
  assert.equal(logs.some((line) => line.includes('坏掉的 json')), false)
  assert.equal(logs.some((line) => line.includes('在吗')), false)
})

// ---- start / stop / 状态 ---------------------------------------------------

test('start/stop：传入 gateway 只调它自己的 start，stop 幂等且不重接 onEvent', (t) => {
  const { dir, api, config } = setup(t)
  const gateway = {
    starts: 0,
    stops: 0,
    started: false,
    onEvent: 'lead-wired',
    start() {
      this.starts += 1
      this.started = true
    },
    stop() {
      this.stops += 1
      this.started = false
      return this.status()
    },
    status() {
      return {
        state: this.started ? 'online' : 'stopped',
        lastEventAt: null,
        seq: null,
        reconnects: 0,
        lastError: '',
      }
    },
  }
  const channel = new QqBotChannel({
    config,
    dataDir: dir,
    api,
    gateway,
    generate: async () => '好',
    now: () => NOON,
  })

  channel.start()
  channel.start()
  assert.equal(gateway.starts, 1)
  assert.equal(gateway.onEvent, 'lead-wired')
  const started = channel.status()
  assert.equal(started.running, true)
  assert.equal(started.gateway.state, 'online')

  channel.stop()
  channel.stop()
  assert.equal(gateway.stops, 1)
  assert.equal(channel.status().running, false)
  assert.equal(channel.status().gateway.state, 'stopped')
})

test('enabled=false 时不启动；没有 api 时给出中文错误', (t) => {
  const disabled = setup(t, { config: { enabled: false } })
  disabled.channel.start()
  assert.equal(disabled.channel.status().running, false)
  assert.match(disabled.channel.status().lastError, /未启用/)

  const bare = new QqBotChannel({
    config: baseConfig({ appId: '', appSecret: '' }),
    dataDir: makeDir(t),
    generate: async () => '好',
    now: () => NOON,
  })
  bare.start()
  assert.equal(bare.status().running, false)
  assert.match(bare.status().lastError, /appId|appSecret/)
})

// ---- 共享记忆摘要 / 其他边界 -----------------------------------------------

test('shareToSharedMemory=true 时才把每轮摘要交给 onSummarize', async (t) => {
  const summaries = []
  const on = setup(t, {
    config: { shareToSharedMemory: true },
    onSummarize: (item) => summaries.push(item),
  })
  await on.channel.handleEvent(c2cEvent('m1', '在吗'))
  assert.equal(summaries.length, 1)
  assert.equal(summaries[0].kind, 'user')
  assert.equal(summaries[0].id, 'u1')
  assert.ok(summaries[0].summary.includes('在吗'))
  assert.ok(summaries[0].summary.includes('好嘞'))
  assert.equal(summaries[0].userText, '在吗')
  assert.equal(summaries[0].reply, '好嘞')

  const off = setup(t, {
    config: { shareToSharedMemory: false },
    onSummarize: (item) => summaries.push(item),
  })
  await off.channel.handleEvent(c2cEvent('m2', '在吗'))
  assert.equal(summaries.length, 1)
})

test('非消息事件忽略；空正文 / 缺 msgId 不发送', async (t) => {
  const { channel, api } = setup(t)
  assert.equal((await channel.handleEvent({ type: 'READY', id: 'r1', data: {} })).handled, false)
  assert.equal((await channel.handleEvent({ type: 'C2C_MESSAGE_CREATE', data: {} })).handled, false)

  const empty = await channel.handleEvent(c2cEvent('m1', '   '))
  assert.equal(empty.replied, false)
  assert.equal(empty.reason, 'empty')

  const noMsgId = {
    type: 'C2C_MESSAGE_CREATE',
    id: 'event-x',
    data: { content: '在吗', author: { user_openid: 'u1' } },
  }
  const noMsgIdResult = await channel.handleEvent(noMsgId)
  assert.equal(noMsgIdResult.replied, false)
  assert.equal(noMsgIdResult.reason, 'no-msg-id')
  assert.equal(api.sent.length, 0)
})

test('单个联系人历史条数受 maxHistoryPerContact 限制', async (t) => {
  const { channel } = setup(t, { config: { maxHistoryPerContact: 2 } })
  await channel.handleEvent(c2cEvent('m1', '一'))
  await channel.handleEvent(c2cEvent('m2', '二'))
  await channel.handleEvent(c2cEvent('m3', '三'))
  const history = channel.historyOf('u1')
  assert.equal(history.length, 2)
  assert.deepEqual(history.map((item) => item.text), ['三', '好嘞'])
})
