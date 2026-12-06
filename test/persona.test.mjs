import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  readPersonaCard,
  summarizePersonaState,
  buildPersonaContext,
  buildChannelRules,
  buildChatPrompt,
  buildPromptAnchor,
  compactPersonaLine,
} from '../lib/persona.mjs'

const TEMP_DIRS = []
function tempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xinhu-persona-card-'))
  TEMP_DIRS.push(dir)
  return dir
}
process.on('exit', () => {
  for (const dir of TEMP_DIRS) { try { fs.rmSync(dir, { recursive: true, force: true }) } catch {} }
})

const CARD = ['# 测试人格', '', '你是测试人格，用户的老搭档。', '说话短、直、有活人味。'].join('\n')

test('人格卡只读解析，缺失时降级', () => {
  const dir = tempDir()
  const file = path.join(dir, 'role-card.md')
  fs.writeFileSync(file, CARD)
  const card = readPersonaCard(file)
  assert.equal(card.exists, true)
  assert.equal(card.text, CARD)
  assert.equal(card.chars, [...CARD].length)
  assert.match(card.sha256, /^[a-f0-9]{64}$/)
  assert.match(compactPersonaLine(card), /字 · sha/)

  const missing = readPersonaCard(path.join(dir, 'nope.md'))
  assert.equal(missing.exists, false)
  assert.equal(missing.text, '')
})

test('人格状态只返回摘要，不返回观察原文', () => {
  const dir = tempDir()
  const file = path.join(dir, 'state.json')
  const now = Date.now()
  fs.writeFileSync(file, JSON.stringify({
    version: 1,
    generation: 652,
    observations: [{ videoId: '1', observedAt: now, transcript: '不要出现的正文' }],
    interests: [
      { topic: 'AI漫剧', signal: 'neutral', updatedAt: now },
      { topic: '像素风', signal: 'like', updatedAt: now - 1000 },
    ],
    behavior: { viewings: [1, 2, 3], actions: [1] },
  }))
  const summary = summarizePersonaState(file)
  assert.equal(summary.ok, true)
  assert.equal(summary.interests.total, 2)
  assert.equal(summary.interests.neutral, 1)
  assert.equal(summary.interests.like, 1)
  assert.equal(summary.observations, 1)
  assert.equal(summary.behavior.viewings, 3)
  assert.equal(JSON.stringify(summary).includes('不要出现的正文'), false)
})

test('损坏的人格状态返回 ok:false 而不是抛异常', () => {
  const dir = tempDir()
  const file = path.join(dir, 'state.json')
  fs.writeFileSync(file, '{broken')
  const summary = summarizePersonaState(file)
  assert.equal(summary.ok, false)
  assert.match(summary.error, /JSON|无效/)
})

test('提示词包含人格卡、摘要与回复规则', () => {
  const card = { exists: true, text: CARD, chars: CARD.length, sha256: 'a'.repeat(64) }
  const stateSummary = { ok: true, interests: { total: 3, like: 1, dislike: 0, neutral: 2, topics: [{ topic: 'AI漫剧', signal: 'like' }] }, observations: 5 }
  const prompt = buildChatPrompt({ card, stateSummary, memoryDigest: '- [persona-note] 用户喜欢蓝色', channel: 'QQ' })
  assert.match(prompt, /测试人格/)
  assert.match(prompt, /AI漫剧/)
  assert.match(prompt, /用户喜欢蓝色/)
  assert.match(prompt, /被问是不是 AI/)
  assert.match(prompt, /不输出 API Key/)
  assert.match(buildChannelRules({ channel: 'QQ' }), /QQ/)

  const anchor = buildPromptAnchor({ card, stateSummary })
  assert.match(anchor, /弧梦大肥鱼通用聊天插件/)
  assert.ok(anchor.length > 100)
})

test('长内容按上限截断', () => {
  const card = { exists: true, text: '很长'.repeat(3000), chars: 6000, sha256: 'b'.repeat(64) }
  const context = buildPersonaContext({ card, maxChars: 200 })
  assert.ok(context.length <= 201)
  assert.ok(context.endsWith('…'))
  assert.equal(buildPersonaContext({ card: null, stateSummary: null, memoryDigest: '' }), '')
})
