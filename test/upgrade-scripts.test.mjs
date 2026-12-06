import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'check-douyin-upgrade.mjs')

const TEMP_DIRS = []
function tempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xinhu-persona-upgrade-'))
  TEMP_DIRS.push(dir)
  return dir
}
process.on('exit', () => {
  for (const dir of TEMP_DIRS) { try { fs.rmSync(dir, { recursive: true, force: true }) } catch {} }
})

function makeFixture() {
  const root = tempDir()
  const stateDir = path.join(root, 'state')
  const memoryDir = path.join(root, 'memory')
  fs.mkdirSync(stateDir, { recursive: true })
  fs.mkdirSync(path.join(memoryDir, 'persona'), { recursive: true })
  fs.writeFileSync(path.join(memoryDir, 'persona', 'role-card.md'), '# 测试人格\n')
  const windows = []
  for (const block of ['08', '12', '18', '21']) {
    for (const index of [0, 1, 2, 3, 4]) {
      const start = index * 11
      const pad = (value) => String(value).padStart(2, '0')
      windows.push(`${block}:${pad(start)}-${block}:${pad(start + 10)}`)
    }
  }
  const policyFile = path.join(stateDir, 'video-policy.json')
  fs.writeFileSync(policyFile, JSON.stringify({ version: 1, timeZone: 'Asia/Shanghai', sessionMinutes: 10, windows }, null, 2))
  fs.writeFileSync(path.join(stateDir, 'watch-schedule-policy.json'), JSON.stringify({ maxRequests: 100, enabled: true }))
  fs.writeFileSync(path.join(stateDir, 'watch-state.json'), JSON.stringify({ status: 'idle' }))
  const location = path.join(root, 'runtime-location.json')
  fs.writeFileSync(location, JSON.stringify({ version: 1, stateDir, memoryDir, memoryDbPath: path.join(memoryDir, 'shared.sqlite') }))
  return { root, stateDir, memoryDir, policyFile, location, windows }
}

function run(args, fixture) {
  const env = {
    ...process.env,
    DSH_HOME: path.join(fixture.root, 'dsh-home'),
    // 覆盖测试进程可能继承的真实 profile 目录，确保读到的是 fixture 环境。
    DSH_PROFILE_DIR: path.join(fixture.root, 'no-profile'),
    XINHU_PERSONA_HOME: path.join(fixture.root, 'persona-home'),
    DOUYIN_RUNTIME_LOCATION_FILE: fixture.location,
  }
  return spawnSync(process.execPath, [SCRIPT, ...args], { env, encoding: 'utf8' })
}

test('douyin-compat：只读报告可输出 JSON，未安装版本判 missing', () => {
  const fixture = makeFixture()
  const script = path.join(path.dirname(SCRIPT), 'douyin-compat.mjs')
  const env = {
    ...process.env,
    DSH_HOME: path.join(fixture.root, 'dsh-home'),
    // 覆盖测试进程可能继承的真实 profile 目录，确保读到的是 fixture 环境。
    DSH_PROFILE_DIR: path.join(fixture.root, 'no-profile'),
    XINHU_PERSONA_HOME: path.join(fixture.root, 'persona-home'),
    DOUYIN_RUNTIME_LOCATION_FILE: fixture.location,
  }
  const result = spawnSync(process.execPath, [script, '--json'], { env, encoding: 'utf8' })
  assert.equal(result.status, 0, result.stdout + result.stderr)
  const report = JSON.parse(result.stdout)
  assert.equal(report.ok, true)
  assert.equal(report.compatibility.level, 'missing')
  assert.equal(report.runtime.available, true)
  assert.ok(report.files.some((item) => item.name === 'video-policy.json' && item.exists))
  assert.ok(Array.isArray(report.advice) && report.advice.length > 0)
  // 只读：不改 fixture 的时段文件
  assert.equal(fs.readFileSync(fixture.policyFile, 'utf8').includes('"windows"'), true)
})

test('默认只检查：报告阻塞，不改 video-policy', () => {
  const fixture = makeFixture()
  const before = fs.readFileSync(fixture.policyFile, 'utf8')
  const result = run([], fixture)
  assert.equal(result.status, 1)
  assert.match(result.stdout, /超过 1\.5\.0 的 16 个上限|时段 20 个/)
  assert.equal(fs.readFileSync(fixture.policyFile, 'utf8'), before)
  assert.equal(fs.existsSync(`${fixture.policyFile}.bak-`) === true, false)
})

test('--proposal 只写提议文件，不动原文件', () => {
  const fixture = makeFixture()
  const before = fs.readFileSync(fixture.policyFile, 'utf8')
  const result = run(['--proposal'], fixture)
  assert.equal(result.status, 1)
  assert.equal(fs.readFileSync(fixture.policyFile, 'utf8'), before)
  // 提议文件写本插件数据目录（XINHU_PERSONA_HOME），不写伪人插件 state 目录。
  const proposalFile = path.join(fixture.root, 'persona-home', 'video-policy-proposed.json')
  assert.equal(fs.existsSync(proposalFile), true)
  const proposal = JSON.parse(fs.readFileSync(proposalFile, 'utf8'))
  assert.ok(proposal.windows.length >= 1 && proposal.windows.length <= 16)
  assert.equal(proposal.dailyMinutes, 200)
  assert.equal(proposal.dailyRequests, 100)
})

test('--apply 先备份再合并，写完可以再次通过检查', () => {
  const fixture = makeFixture()
  const result = run(['--apply'], fixture)
  assert.equal(result.status, 0, result.stdout + result.stderr)
  const merged = JSON.parse(fs.readFileSync(fixture.policyFile, 'utf8'))
  assert.ok(merged.windows.length >= 1 && merged.windows.length <= 16)
  assert.equal(merged.windows.length, 4)
  assert.equal(merged.enabled, false)
  assert.equal(merged.dailyMinutes, 200)
  assert.equal(merged.dailyRequests, 100)
  assert.equal(merged.sessionMinutes, undefined)

  const backups = fs.readdirSync(fixture.stateDir).filter((name) => name.startsWith('video-policy.json.bak-'))
  assert.equal(backups.length, 1)
  const backup = JSON.parse(fs.readFileSync(path.join(fixture.stateDir, backups[0]), 'utf8'))
  assert.equal(backup.windows.length, 20)

  const again = run([], fixture)
  assert.equal(again.status, 0, again.stdout + again.stderr)
  assert.match(again.stdout, /没有阻塞项/)
})
