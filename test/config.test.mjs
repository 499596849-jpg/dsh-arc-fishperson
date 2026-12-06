import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DEFAULT_CONFIG, loadConfig, saveConfig, normalizeConfig, publicConfig, resolveAppSecret } from '../lib/config.mjs'

const TEMP_DIRS = []
function tempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xinhu-persona-config-'))
  TEMP_DIRS.push(dir)
  return dir
}
process.on('exit', () => {
  for (const dir of TEMP_DIRS) { try { fs.rmSync(dir, { recursive: true, force: true }) } catch {} }
})

test('首次加载写默认配置，字段完整', () => {
  const dir = tempDir()
  const loaded = loadConfig({ dataDir: dir })
  assert.equal(loaded.created, true)
  assert.equal(fs.existsSync(loaded.path), true)
  assert.equal(loaded.config.qqbot.enabled, false)
  assert.equal(loaded.config.qqbot.sandbox, true)
  assert.equal(loaded.config.ops.enabled, true)
  assert.deepEqual(loaded.config.qqbot.allowlist, { users: [], groups: [] })
  assert.equal(loaded.warnings.length, 0)
})

test('saveConfig 深合并并拒绝未知字段', () => {
  const dir = tempDir()
  loadConfig({ dataDir: dir })
  const saved = saveConfig({ qqbot: { enabled: true, allowlist: { users: ['u1'] }, quietStart: 22 } }, { dataDir: dir })
  assert.equal(saved.config.qqbot.enabled, true)
  assert.deepEqual(saved.config.qqbot.allowlist.users, ['u1'])
  assert.equal(saved.config.qqbot.quietStart, 22)
  assert.equal(saved.config.qqbot.quietEnd, DEFAULT_CONFIG.qqbot.quietEnd)
  assert.throws(() => saveConfig({ evil: true }, { dataDir: dir }), /不支持修改的配置项/)
  const reloaded = loadConfig({ dataDir: dir })
  assert.equal(reloaded.config.qqbot.enabled, true)
})

test('normalizeConfig 夹取范围、丢弃坏值', () => {
  const normalized = normalizeConfig({
    qqbot: {
      quietStart: 99,
      dailyReplyBudget: -4,
      allowlist: { users: ['a', 'a', '', 3], groups: 'bad' },
      model: { provider: 123 },
    },
    persona: { digestMaxChars: 1 },
    hubUrl: 'http://127.0.0.1:4787///',
  })
  assert.equal(normalized.qqbot.quietStart, 23)
  assert.equal(normalized.qqbot.dailyReplyBudget, 1)
  assert.deepEqual(normalized.qqbot.allowlist.users, ['a'])
  assert.deepEqual(normalized.qqbot.allowlist.groups, [])
  assert.equal(normalized.qqbot.model.provider, '')
  assert.equal(normalized.persona.digestMaxChars, 400)
  assert.equal(normalized.hubUrl, 'http://127.0.0.1:4787')
})

test('publicConfig 不回显 appSecret，resolveAppSecret 环境变量优先', () => {
  const config = normalizeConfig({ qqbot: { appId: 'app', appSecret: 'super-secret-value', appSecretEnv: 'MY_SECRET' } })
  const shown = publicConfig(config)
  assert.equal(shown.qqbot.appSecret, '[已配置]')
  assert.equal(shown.qqbot.appSecretConfigured, true)
  assert.equal(JSON.stringify(shown).includes('super-secret-value'), false)

  const fromEnv = resolveAppSecret(config, { MY_SECRET: 'from-env' })
  assert.equal(fromEnv.value, 'from-env')
  assert.equal(fromEnv.source, 'env:MY_SECRET')
  const fromFile = resolveAppSecret(config, {})
  assert.equal(fromFile.value, 'super-secret-value')
  assert.equal(fromFile.source, 'settings')
  assert.equal(resolveAppSecret(normalizeConfig({}), {}).value, '')
})

test('QQ 接口地址只允许 qq.com，空值表示跟随 sandbox', () => {
  assert.equal(normalizeConfig({ qqbot: { apiBase: 'https://evil.example.com' } }).qqbot.apiBase, '')
  assert.equal(normalizeConfig({ qqbot: { apiBase: 'https://api.sgroup.qq.com' } }).qqbot.apiBase, 'https://api.sgroup.qq.com')
  assert.equal(normalizeConfig({ qqbot: { apiBase: 'https://sandbox.api.sgroup.qq.com/' } }).qqbot.apiBase, 'https://sandbox.api.sgroup.qq.com')
  assert.equal(normalizeConfig({ qqbot: { apiBase: 'http://user:pass@api.sgroup.qq.com' } }).qqbot.apiBase, '')
  assert.equal(normalizeConfig({}).qqbot.apiBase, '')
  assert.equal(normalizeConfig({}).qqbot.sandbox, true)
  assert.equal(normalizeConfig({ qqbot: { sandbox: false } }).qqbot.sandbox, false)
})

test('损坏的 settings.json 不覆盖原文件，按默认运行并给出警告', () => {
  const dir = tempDir()
  const file = path.join(dir, 'settings.json')
  fs.writeFileSync(file, '{broken')
  const loaded = loadConfig({ dataDir: dir })
  assert.equal(loaded.warnings.length, 1)
  assert.equal(fs.readFileSync(file, 'utf8'), '{broken')
  assert.equal(loaded.config.version, 1)
})
