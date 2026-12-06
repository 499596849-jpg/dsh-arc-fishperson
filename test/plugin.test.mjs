import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

/**
 * 用假的 Cordis ctx 拉起插件：验证 apply 不抛、工具注册齐全、核心工具可执行。
 * 不访问网络、不联网关；QQ 通道保持未启用。
 */
test('apply 注册 8 个工具，persona_status / persona_health 可执行', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xinhu-persona-plugin-'))
  const previousHome = process.env.DSH_HOME
  const previousPersonaHome = process.env.XINHU_PERSONA_HOME
  process.env.DSH_HOME = dir
  process.env.XINHU_PERSONA_HOME = path.join(dir, 'persona-data')
  // 预先写入配置：hubUrl 指向一个关闭端口，避免测试真的去连本机中枢
  fs.mkdirSync(process.env.XINHU_PERSONA_HOME, { recursive: true })
  fs.writeFileSync(path.join(process.env.XINHU_PERSONA_HOME, 'settings.json'), JSON.stringify({ version: 1, hubUrl: 'http://127.0.0.1:59999' }))
  try {
    const { apply } = await import('../index.js')
    const registered = new Map()
    const cleanups = []
    const ctx = {
      tools: {
        register(definition) {
          assert.ok(!registered.has(definition.name), `重复注册工具 ${definition.name}`)
          assert.ok(definition.description && definition.description.length > 8, `${definition.name} 缺描述`)
          assert.ok(definition.parameters && typeof definition.parameters === 'object', `${definition.name} 缺参数 schema`)
          assert.ok(definition.output && typeof definition.output.render === 'function', `${definition.name} 缺 output`)
          registered.set(definition.name, definition)
          return () => registered.delete(definition.name)
        },
      },
      effect(fn) {
        cleanups.push(fn())
      },
      get() { return undefined },
      systemPrompt: undefined,
    }
    apply(ctx)

    const expected = [
      'persona_status', 'persona_recall', 'persona_remember', 'persona_health',
      'qqbot_status', 'qqbot_allow', 'qqbot_control', 'persona_config',
    ]
    assert.deepEqual([...registered.keys()].sort(), expected.slice().sort())

    const status = await registered.get('persona_status').execute({})
    assert.equal(status.ok, true)
    assert.equal(status.douyin.available, false)
    assert.equal(status.qqbot.running, false)
    assert.ok(Array.isArray(status.warnings))
    assert.equal(status.integrations.hub.reachable, false)
    assert.match(status.integrations.hub.url, /59999/)
    assert.equal(typeof status.integrations.douyinPlugin.installed, 'boolean')
    assert.equal(typeof status.integrations.douyinPlugin.version, 'string')
    assert.ok(
      ['missing', 'ok', 'untested', 'unsupported', 'unknown', 'too-old']
        .includes(status.integrations.douyinPlugin.compatibility.level),
    )
    assert.equal(typeof status.integrations.douyinPlugin.compatibility.note, 'string')
    assert.equal(typeof status.integrations.bridge.installed, 'boolean')
    assert.equal(typeof status.integrations.town.installed, 'boolean')

    const health = await registered.get('persona_health').execute({})
    assert.equal(health.ok, true)
    assert.ok(['ok', 'warn', 'critical'].includes(health.status))
    assert.ok(Array.isArray(health.checks))

    const config = await registered.get('persona_config').execute({ action: 'get' })
    assert.equal(config.ok, true)
    assert.equal(config.config.qqbot.appSecret, '')
    assert.equal(config.config.qqbot.enabled, false)

    const statusAgain = await registered.get('qqbot_status').execute({})
    assert.equal(statusAgain.ok, true)
    assert.equal(statusAgain.running, false)
    assert.match(statusAgain.hint, /未启用/)

    const recall = await registered.get('persona_recall').execute({ q: '测试' })
    assert.equal(recall.ok, false)
    assert.match(String(recall.error), /记忆|数据库|不存在|打不开/)

    // persona_config 白名单：路径/接口地址不能通过工具改，安全字段可以。
    const blocked = await registered.get('persona_config').execute({ action: 'set', patch: { memoryDbPath: 'C:\\temp\\evil.sqlite' } })
    assert.equal(blocked.ok, false)
    assert.match(String(blocked.error), /不能通过工具修改/)
    const blockedBase = await registered.get('persona_config').execute({ action: 'set', patch: { qqbot: { apiBase: 'https://evil.example.com' } } })
    assert.equal(blockedBase.ok, false)
    assert.match(String(blockedBase.error), /不能通过工具修改/)
    const allowed = await registered.get('persona_config').execute({ action: 'set', patch: { ops: { intervalMinutes: 45 } } })
    assert.equal(allowed.ok, true)
    assert.equal(allowed.config.ops.intervalMinutes, 45)

    for (const cleanup of cleanups.reverse()) {
      if (typeof cleanup === 'function') cleanup()
    }
    assert.equal(registered.size, 0)
  } finally {
    if (previousHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previousHome
    if (previousPersonaHome === undefined) delete process.env.XINHU_PERSONA_HOME
    else process.env.XINHU_PERSONA_HOME = previousPersonaHome
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
