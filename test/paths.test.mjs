import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { detectDouyin, dshHome, personaDataDir } from '../lib/paths.mjs'

const TEMP_DIRS = []
function tempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xinhu-persona-paths-'))
  TEMP_DIRS.push(dir)
  return dir
}
process.on('exit', () => {
  for (const dir of TEMP_DIRS) { try { fs.rmSync(dir, { recursive: true, force: true }) } catch {} }
})

test('没有运行位置记录时回退默认目录，不创建任何东西', () => {
  const dir = tempDir()
  const result = detectDouyin({ DSH_HOME: dir }, dir)
  assert.equal(result.available, false)
  assert.match(result.locationError, /还没有安装|无法读取/)
  assert.equal(result.stateDir, path.join(dir, 'douyin-browser', 'state'))
  assert.equal(result.memoryDbPath, path.join(dir, 'douyin-browser', 'memory', 'shared.sqlite'))
  assert.equal(result.personaCardPath, path.join(dir, 'douyin-browser', 'memory', 'persona', 'role-card.md'))
  assert.equal(fs.existsSync(result.locationFile), false)
})

test('按 runtime-location.json 解析真实位置，env 可覆盖', () => {
  const dir = tempDir()
  fs.mkdirSync(path.join(dir, 'douyin-browser'), { recursive: true })
  const stateDir = path.join(dir, 'G-state')
  const memoryDir = path.join(dir, 'G-memory')
  fs.writeFileSync(path.join(dir, 'douyin-browser', 'runtime-location.json'), JSON.stringify({
    version: 1,
    stateDir,
    memoryDir,
    memoryDbPath: path.join(memoryDir, 'shared.sqlite'),
  }))
  const result = detectDouyin({ DSH_HOME: dir }, dir)
  assert.equal(result.available, true)
  assert.equal(result.stateDir, stateDir)
  assert.equal(result.memoryDbPath, path.join(memoryDir, 'shared.sqlite'))
  assert.equal(result.personaCardPath, path.join(memoryDir, 'persona', 'role-card.md'))
  assert.equal(result.reportsDir, path.join(memoryDir, 'reports', 'videos'))
  assert.equal(result.videoPolicyPath, path.join(stateDir, 'video-policy.json'))

  const overridden = detectDouyin({ DSH_HOME: dir, DEEPSEEK_SHARED_MEMORY_DB: path.join(dir, 'other.sqlite') }, dir)
  assert.equal(overridden.memoryDbPath, path.join(dir, 'other.sqlite'))
})

test('损坏的位置记录降级为默认位置并给出原因', () => {
  const dir = tempDir()
  fs.mkdirSync(path.join(dir, 'douyin-browser'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'douyin-browser', 'runtime-location.json'), '{not json')
  const result = detectDouyin({ DSH_HOME: dir }, dir)
  assert.equal(result.available, false)
  assert.match(result.locationError, /无法读取/)
  assert.equal(result.stateDir, path.join(dir, 'douyin-browser', 'state'))
})

test('DSH_HOME 与 XINHU_PERSONA_HOME 可覆盖数据目录', () => {
  const home = tempDir()
  assert.equal(dshHome({}, home), path.join(home, '.dsh'))
  assert.equal(personaDataDir({}, home), path.join(home, '.dsh', 'xinhu-persona'))
  const custom = path.join(home, 'custom')
  assert.equal(dshHome({ DSH_HOME: custom }, home), path.normalize(custom))
  assert.equal(personaDataDir({ XINHU_PERSONA_HOME: custom }, home), path.normalize(custom))
})
