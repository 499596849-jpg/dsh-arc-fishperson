#!/usr/bin/env node
/**
 * QQ 官方 QQbot 通道离线自检（不联网、不需要 AppID/AppSecret）。
 *
 * 用假的 api / gateway / generate 跑一遍真实 QqBotChannel：
 * 许可名单放行、名单外进 pending、重复事件去重、静默时段、群 @、状态落盘。
 *
 * 用法：node scripts/qqbot-selftest.mjs
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { QqBotChannel } from '../lib/qqbot.mjs'

const results = []
function check(name, condition, detail = '') {
  results.push({ name, pass: Boolean(condition), detail })
  console.log(`${condition ? '✓' : '✗'} ${name}${detail ? ` — ${detail}` : ''}`)
}

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'xinhu-qqbot-selftest-'))
const sent = []
const api = {
  async sendC2C({ openid, content, msgId, msgSeq }) { sent.push({ kind: 'user', openid, content, msgId, msgSeq }); return { ok: true } },
  async sendGroup({ groupOpenid, content, msgId, msgSeq }) { sent.push({ kind: 'group', openid: groupOpenid, content, msgId, msgSeq }); return { ok: true } },
}
let gatewayStarted = false
const gateway = {
  start() { gatewayStarted = true; return { state: 'online' } },
  stop() { gatewayStarted = false; return { state: 'stopped' } },
  status() { return { state: gatewayStarted ? 'online' : 'stopped' } },
}
const baseConfig = {
  enabled: true,
  allowlist: { users: ['u1'], groups: ['g1'] },
  quietStart: 0,
  quietEnd: 0,
  dailyReplyBudget: 10,
  minReplyIntervalMs: 0,
  maxReplyChars: 200,
  maxHistoryPerContact: 10,
  pendingLimit: 5,
  shareToSharedMemory: false,
}

async function main() {
  const channel = new QqBotChannel({
    config: { ...baseConfig, allowlist: { users: ['u1'], groups: ['g1'] } },
    dataDir: temp,
    api,
    gateway,
    generate: async ({ text }) => `收到：${text}`,
    buildSystemPrompt: async () => '你是测试人格。',
    logger: () => {},
  })
  await channel.start()
  check('start 拉起网关', gatewayStarted && channel.status().running === true)

  const allowed = await channel.handleEvent({
    id: 'evt-1',
    type: 'C2C_MESSAGE_CREATE',
    data: { id: 'msg-1', content: '你好', author: { user_openid: 'u1', username: '测试用户' } },
  })
  check('许可私聊进回复', allowed.replied === true && sent.length === 1, JSON.stringify(allowed))
  check('被动回复带 msgId/msgSeq', sent[0] && sent[0].msgId === 'msg-1' && Number.isInteger(sent[0].msgSeq), JSON.stringify(sent[0]))

  const duplicate = await channel.handleEvent({
    id: 'evt-1',
    type: 'C2C_MESSAGE_CREATE',
    data: { id: 'msg-1', content: '你好', author: { user_openid: 'u1' } },
  })
  check('重复事件去重', duplicate.reason === 'duplicate' && sent.length === 1, JSON.stringify(duplicate))

  const stranger = await channel.handleEvent({
    id: 'evt-2',
    type: 'C2C_MESSAGE_CREATE',
    data: { id: 'msg-2', content: '在不', author: { user_openid: 'u2', username: '陌生人' } },
  })
  check('名单外只进 pending 不回复', stranger.reason === 'pending' && sent.length === 1, JSON.stringify(stranger))
  check('pending 列表可读', channel.pending().users.length === 1, JSON.stringify(channel.pending().users))

  const group = await channel.handleEvent({
    id: 'evt-3',
    type: 'GROUP_AT_MESSAGE_CREATE',
    data: { id: 'msg-3', content: ' 在吗', group_openid: 'g1', author: { member_openid: 'm1', member_name: '群友' } },
  })
  check('许可群 @ 进回复', group.replied === true && sent.length === 2 && sent[1].kind === 'group', JSON.stringify(group))

  const status = channel.status()
  check('status 结构完整', status.running === true && status.allowlist.users.length === 1 && status.pendingCount === 1, JSON.stringify({ running: status.running, pendingCount: status.pendingCount }))
  check('history 落盘', fs.existsSync(path.join(temp, 'qqbot', 'history.json')) && channel.historyOf('u1').length >= 2)
  check('state 落盘', fs.existsSync(path.join(temp, 'qqbot', 'state.json')))

  await channel.stop()
  check('stop 关闭网关', gatewayStarted === false || channel.status().running === false)

  // 静默时段：让当前上海小时落在静默区间
  const hour = Number(new Date(Date.now() + 8 * 3600_000).toISOString().slice(11, 13))
  const quiet = new QqBotChannel({
    config: { ...baseConfig, allowlist: { users: ['u1'], groups: [] }, quietStart: hour, quietEnd: (hour + 1) % 24 },
    dataDir: path.join(temp, 'quiet'),
    api,
    gateway,
    generate: async () => '不该发出去',
    buildSystemPrompt: async () => '',
    logger: () => {},
  })
  const before = sent.length
  const quietResult = await quiet.handleEvent({
    id: 'evt-4',
    type: 'C2C_MESSAGE_CREATE',
    data: { id: 'msg-4', content: '在静默时段', author: { user_openid: 'u1' } },
  })
  check('静默时段不回复', quietResult.reason === 'quiet' && sent.length === before, JSON.stringify(quietResult))
  await quiet.stop()

  const failed = results.filter((item) => !item.pass)
  console.log(`\n结论：${failed.length ? `${failed.length} 项失败` : `全部 ${results.length} 项通过`}（离线自检，未连接真实 QQ 平台）`)
  return failed.length ? 1 : 0
}

try {
  const code = await main()
  fs.rmSync(temp, { recursive: true, force: true })
  process.exit(code)
} catch (error) {
  console.error('自检异常：', String((error && error.stack) || error))
  try { fs.rmSync(temp, { recursive: true, force: true }) } catch {}
  process.exit(1)
}
